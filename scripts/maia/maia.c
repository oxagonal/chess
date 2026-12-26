/*
 * Maia-3 5M's policy, as one small WebAssembly module: a position and two ratings in, a score for every move out.
 *
 * Maia-3 (CSSLab, University of Toronto: "Chessformer", ICLR 2026) is a transformer over the 64 squares. This is its
 * forward pass and nothing else (no search, no value head), written for this one net's sizes, so the whole runtime is
 * a few kilobytes and about 10 MB of memory; a general one (onnxruntime-web) is a 15 MB module before the net.
 *
 * Build: scripts/maia/build.sh (clang with the wasm32 target). The weights are the file scripts/fetch-maia.mjs makes:
 * matrices as 8-bit numbers with one scale per output, in the order `net_run` reads them, packed eight outputs at a
 * time (for output block p, for input k: eight weights), so unpacking a layer is one straight pass.
 */
#include <stdint.h>
#include <wasm_simd128.h>

#define T 64            /* tokens: the squares, a1 = 0 … h8 = 63, from the mover's side */
#define D 256           /* width */
#define L 8             /* layers */
#define H 8             /* heads */
#define DH (D / H)      /* width of a head */
#define FF 512          /* feed-forward width */
#define G 64            /* geometric attention bias: templates */
#define BOARDS 8        /* this position and the seven before it */
#define PIECES 12
#define ELO 128         /* a rating's embedding, one for each player */
#define IN (BOARDS * PIECES + 2 * ELO)
#define MOVES (T * T + 256)

#define NET_BYTES 5270528
#define EXPORT(name) __attribute__((export_name(#name)))
#define ALIGNED __attribute__((aligned(16)))

static uint8_t net[NET_BYTES] ALIGNED;
static uint8_t boards[BOARDS * T];       /* 0 empty, else 1–12: P N B R Q K of the mover, then the other side's */
static float logits[MOVES] ALIGNED;

EXPORT(net_ptr) uint8_t *net_ptr(void) { return net; }
EXPORT(net_bytes) int net_bytes(void) { return NET_BYTES; }
EXPORT(boards_ptr) uint8_t *boards_ptr(void) { return boards; }
EXPORT(logits_ptr) float *logits_ptr(void) { return logits; }

/* One matrix, unpacked (the largest: 3 × 256 outputs from 256 inputs); the shared bias templates stay unpacked. */
static float w[3 * D * IN] ALIGNED;
static float templates[T * T * G] ALIGNED;
static int templates_ready;

static float x[T * D] ALIGNED, y[T * D] ALIGNED, qkv[T * 3 * D] ALIGNED, hidden[T * FF] ALIGNED;
static float gab[H * T * T] ALIGNED, att[T * T] ALIGNED, packed[T * T] ALIGNED;

/* ------------------------------------------------------------------ functions of four numbers at a time */

static inline v128_t f(float v) { return wasm_f32x4_splat(v); }

static inline v128_t exp4(v128_t v) {
  v = wasm_f32x4_max(wasm_f32x4_min(v, f(88.0f)), f(-87.3f));
  v128_t n = wasm_f32x4_nearest(wasm_f32x4_mul(v, f(1.44269504088896341f)));
  v = wasm_f32x4_sub(v, wasm_f32x4_mul(n, f(0.693359375f)));
  v = wasm_f32x4_add(v, wasm_f32x4_mul(n, f(2.12194440e-4f)));
  v128_t p = f(1.9875691500e-4f);
  p = wasm_f32x4_add(wasm_f32x4_mul(p, v), f(1.3981999507e-3f));
  p = wasm_f32x4_add(wasm_f32x4_mul(p, v), f(8.3334519073e-3f));
  p = wasm_f32x4_add(wasm_f32x4_mul(p, v), f(4.1665795894e-2f));
  p = wasm_f32x4_add(wasm_f32x4_mul(p, v), f(1.6666665459e-1f));
  p = wasm_f32x4_add(wasm_f32x4_mul(p, v), f(5.0000001201e-1f));
  p = wasm_f32x4_add(wasm_f32x4_mul(wasm_f32x4_mul(p, v), v), wasm_f32x4_add(v, f(1.0f)));
  v128_t e = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23);
  return wasm_f32x4_mul(p, e);
}

/* The exact GELU, x/2 · (1 + erf(x/√2)); erf to about 1e-7 (Numerical Recipes' erfc fit). */
static inline v128_t gelu4(v128_t v) {
  static const float c[] = {-0.82215223f, 1.48851587f, -1.13520398f, 0.27886807f, -0.18628806f, 0.09678418f, 0.37409196f, 1.00002368f, -1.26551223f};
  v128_t z = wasm_f32x4_mul(v, f(0.70710678118654752f)), a = wasm_f32x4_abs(z);
  v128_t t = wasm_f32x4_div(f(1.0f), wasm_f32x4_add(f(1.0f), wasm_f32x4_mul(a, f(0.5f))));
  v128_t p = f(0.17087277f);
  for (int i = 0; i < 9; i++) p = wasm_f32x4_add(wasm_f32x4_mul(p, t), f(c[i]));
  v128_t tail = wasm_f32x4_mul(t, exp4(wasm_f32x4_sub(p, wasm_f32x4_mul(a, a)))); /* erfc(|z|) */
  v128_t sign = wasm_v128_and(z, wasm_i32x4_splat((int)0x80000000));
  v128_t erf = wasm_v128_xor(wasm_f32x4_sub(f(1.0f), tail), sign);
  return wasm_f32x4_mul(wasm_f32x4_mul(v, f(0.5f)), wasm_f32x4_add(f(1.0f), erf));
}

static void gelu(float *v, int n) {
  for (int i = 0; i < n; i += 4) wasm_v128_store(v + i, gelu4(wasm_v128_load(v + i)));
}

static inline float sum4(v128_t v) {
  return wasm_f32x4_extract_lane(v, 0) + wasm_f32x4_extract_lane(v, 1) + wasm_f32x4_extract_lane(v, 2) + wasm_f32x4_extract_lane(v, 3);
}

/* ------------------------------------------------------------------ matrices */

/* out[r][j] = Σk in[r][k] · W[j][k] for `rows` rows, W in blocks of eight outputs. */
static void multiply(const float *in, int in_step, int rows, int n, const float *W, int m, float *out, int out_step) {
  for (int p = 0; p < m; p += 8, W += 8 * n) {
    int r = 0;
    for (; r + 4 <= rows; r += 4) {
      const float *a = in + r * in_step, *b = a + in_step, *c = b + in_step, *d = c + in_step, *q = W;
      v128_t a0 = f(0), a1 = a0, b0 = a0, b1 = a0, c0 = a0, c1 = a0, d0 = a0, d1 = a0;
      for (int k = 0; k < n; k++, q += 8) {
        v128_t w0 = wasm_v128_load(q), w1 = wasm_v128_load(q + 4), s;
        s = wasm_v128_load32_splat(a + k);
        a0 = wasm_f32x4_add(a0, wasm_f32x4_mul(s, w0));
        a1 = wasm_f32x4_add(a1, wasm_f32x4_mul(s, w1));
        s = wasm_v128_load32_splat(b + k);
        b0 = wasm_f32x4_add(b0, wasm_f32x4_mul(s, w0));
        b1 = wasm_f32x4_add(b1, wasm_f32x4_mul(s, w1));
        s = wasm_v128_load32_splat(c + k);
        c0 = wasm_f32x4_add(c0, wasm_f32x4_mul(s, w0));
        c1 = wasm_f32x4_add(c1, wasm_f32x4_mul(s, w1));
        s = wasm_v128_load32_splat(d + k);
        d0 = wasm_f32x4_add(d0, wasm_f32x4_mul(s, w0));
        d1 = wasm_f32x4_add(d1, wasm_f32x4_mul(s, w1));
      }
      float *o = out + r * out_step + p;
      wasm_v128_store(o, a0), wasm_v128_store(o + 4, a1), o += out_step;
      wasm_v128_store(o, b0), wasm_v128_store(o + 4, b1), o += out_step;
      wasm_v128_store(o, c0), wasm_v128_store(o + 4, c1), o += out_step;
      wasm_v128_store(o, d0), wasm_v128_store(o + 4, d1);
    }
    for (; r < rows; r++) {
      const float *a = in + r * in_step, *q = W;
      v128_t a0 = f(0), a1 = a0;
      for (int k = 0; k < n; k++, q += 8) {
        v128_t s = wasm_v128_load32_splat(a + k);
        a0 = wasm_f32x4_add(a0, wasm_f32x4_mul(s, wasm_v128_load(q)));
        a1 = wasm_f32x4_add(a1, wasm_f32x4_mul(s, wasm_v128_load(q + 4)));
      }
      wasm_v128_store(out + r * out_step + p, a0);
      wasm_v128_store(out + r * out_step + p + 4, a1);
    }
  }
}

static const uint8_t *at; /* where we are in the net's file */

static const float *floats(int n) {
  const float *v = (const float *)at;
  at += n * 4;
  return v;
}

/* The next matrix of the file: a scale for each of its m outputs, then the weights, eight outputs at a time. */
static const float *matrix(int m, int n, float *into) {
  const float *scale = floats(m);
  const int8_t *q = (const int8_t *)at;
  at += m * n;
  float *o = into;
  for (int p = 0; p < m; p += 8) {
    v128_t s0 = wasm_v128_load(scale + p), s1 = wasm_v128_load(scale + p + 4);
    for (int k = 0; k < n; k++, q += 8, o += 8) {
      v128_t h = wasm_i16x8_load8x8(q);
      wasm_v128_store(o, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_extend_low_i16x8(h)), s0));
      wasm_v128_store(o + 4, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_extend_high_i16x8(h)), s1));
    }
  }
  return into;
}

static void add_bias(float *v, const float *b, int rows, int n) {
  for (int r = 0; r < rows; r++, v += n)
    for (int i = 0; i < n; i += 4) wasm_v128_store(v + i, wasm_f32x4_add(wasm_v128_load(v + i), wasm_v128_load(b + i)));
}

static void linear(const float *in, int rows, int n, int m, float *out) {
  const float *W = matrix(m, n, w);
  multiply(in, n, rows, n, W, m, out, m);
  add_bias(out, floats(m), rows, m);
}

/* ------------------------------------------------------------------ norms */

static void layer_norm(float *v, int rows, int n, const float *scale, const float *bias) {
  for (int r = 0; r < rows; r++, v += n) {
    v128_t s = f(0);
    for (int i = 0; i < n; i += 4) s = wasm_f32x4_add(s, wasm_v128_load(v + i));
    v128_t mean = f(sum4(s) / n);
    s = f(0);
    for (int i = 0; i < n; i += 4) {
      v128_t d = wasm_f32x4_sub(wasm_v128_load(v + i), mean);
      s = wasm_f32x4_add(s, wasm_f32x4_mul(d, d));
    }
    v128_t k = f(1.0f / __builtin_sqrtf(sum4(s) / n + 1e-5f));
    for (int i = 0; i < n; i += 4) {
      v128_t d = wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(v + i), mean), k);
      wasm_v128_store(v + i, wasm_f32x4_add(wasm_f32x4_mul(d, wasm_v128_load(scale + i)), wasm_v128_load(bias + i)));
    }
  }
}

/* x = rms(x + d) · scale */
static void add_rms(float *v, const float *d, int rows, int n, const float *scale) {
  for (int r = 0; r < rows; r++, v += n, d += n) {
    v128_t s = f(0);
    for (int i = 0; i < n; i += 4) {
      v128_t a = wasm_f32x4_add(wasm_v128_load(v + i), wasm_v128_load(d + i));
      wasm_v128_store(v + i, a);
      s = wasm_f32x4_add(s, wasm_f32x4_mul(a, a));
    }
    v128_t k = f(1.0f / __builtin_sqrtf(sum4(s) / n + 1.1920929e-07f));
    for (int i = 0; i < n; i += 4) wasm_v128_store(v + i, wasm_f32x4_mul(wasm_f32x4_mul(wasm_v128_load(v + i), k), wasm_v128_load(scale + i)));
  }
}

static void softmax(float *v, int rows, int n) {
  for (int r = 0; r < rows; r++, v += n) {
    v128_t top = wasm_v128_load(v), s = f(0);
    for (int i = 4; i < n; i += 4) top = wasm_f32x4_max(top, wasm_v128_load(v + i));
    float a = wasm_f32x4_extract_lane(top, 0), b = wasm_f32x4_extract_lane(top, 1), c = wasm_f32x4_extract_lane(top, 2), d = wasm_f32x4_extract_lane(top, 3);
    a = a > b ? a : b, c = c > d ? c : d;
    top = f(a > c ? a : c);
    for (int i = 0; i < n; i += 4) {
      v128_t e = exp4(wasm_f32x4_sub(wasm_v128_load(v + i), top));
      wasm_v128_store(v + i, e);
      s = wasm_f32x4_add(s, e);
    }
    v128_t k = f(1.0f / sum4(s));
    for (int i = 0; i < n; i += 4) wasm_v128_store(v + i, wasm_f32x4_mul(wasm_v128_load(v + i), k));
  }
}

/* ------------------------------------------------------------------ the net */

/* The tokens: which piece is on each square now and in the seven positions before, and both ratings (each between
   the net's 0 and 5000 embeddings). A sum of columns rather than a product: a square's input is nearly all zeros. */
static void embed(float self, float other) {
  const float *W = matrix(D, IN, w), *bias = floats(D), *low = floats(ELO), *high = floats(ELO);
  static float rest[D] ALIGNED, elo[2 * ELO] ALIGNED;
  float s = self < 0 ? 0 : self > 5000 ? 1 : self / 5000, o = other < 0 ? 0 : other > 5000 ? 1 : other / 5000;
  for (int i = 0; i < ELO; i++) {
    elo[i] = s * low[i] + (1 - s) * high[i];
    elo[ELO + i] = o * low[i] + (1 - o) * high[i];
  }
  for (int p = 0; p < D; p += 8) {
    const float *block = W + p * IN;
    v128_t a = wasm_v128_load(bias + p), b = wasm_v128_load(bias + p + 4);
    for (int k = 0; k < 2 * ELO; k++) {
      const float *q = block + (BOARDS * PIECES + k) * 8;
      a = wasm_f32x4_add(a, wasm_f32x4_mul(f(elo[k]), wasm_v128_load(q)));
      b = wasm_f32x4_add(b, wasm_f32x4_mul(f(elo[k]), wasm_v128_load(q + 4)));
    }
    wasm_v128_store(rest + p, a), wasm_v128_store(rest + p + 4, b);
    for (int t = 0; t < T; t++) {
      a = wasm_v128_load(rest + p), b = wasm_v128_load(rest + p + 4);
      for (int h = 0; h < BOARDS; h++) {
        int piece = boards[h * T + t];
        if (!piece) continue;
        const float *q = block + (h * PIECES + piece - 1) * 8;
        a = wasm_f32x4_add(a, wasm_v128_load(q)), b = wasm_f32x4_add(b, wasm_v128_load(q + 4));
      }
      wasm_v128_store(x + t * D + p, a), wasm_v128_store(x + t * D + p + 4, b);
    }
  }
}

/* The net's own touch: from the average square, a bias for how much each square looks at each other one. */
static void attention_bias(void) {
  static float mean[D] ALIGNED, a[G] ALIGNED, b[H * G] ALIGNED;
  for (int i = 0; i < D; i += 4) {
    v128_t s = f(0);
    for (int t = 0; t < T; t++) s = wasm_f32x4_add(s, wasm_v128_load(x + t * D + i));
    wasm_v128_store(mean + i, wasm_f32x4_mul(s, f(1.0f / T)));
  }
  linear(mean, 1, D, G, a);
  gelu(a, G);
  const float *s1 = floats(G), *b1 = floats(G);
  layer_norm(a, 1, G, s1, b1);
  linear(a, 1, G, H * G, b);
  gelu(b, H * G);
  const float *s2 = floats(H * G), *b2 = floats(H * G);
  layer_norm(b, 1, H * G, s2, b2);
  multiply(b, G, H, G, templates, T * T, gab, T * T);
}

static void layer(void) {
  attention_bias();
  const float *W = matrix(3 * D, D, w);
  multiply(x, D, T, D, W, 3 * D, qkv, 3 * D);
  for (int h = 0; h < H; h++) {
    const float *q = qkv + h * DH, *k = qkv + D + h * DH, *v = qkv + 2 * D + h * DH;
    for (int p = 0; p < T; p += 8)
      for (int d = 0; d < DH; d++)
        for (int i = 0; i < 8; i++) packed[p * DH + d * 8 + i] = k[(p + i) * 3 * D + d] * 0.17677669529663687f; /* 1/√32 */
    multiply(q, 3 * D, T, DH, packed, T, att, T);
    add_bias(att, gab + h * T * T, 1, T * T);
    softmax(att, T, T);
    for (int p = 0; p < DH; p += 8)
      for (int t = 0; t < T; t++) {
        wasm_v128_store(packed + p * T + t * 8, wasm_v128_load(v + t * 3 * D + p));
        wasm_v128_store(packed + p * T + t * 8 + 4, wasm_v128_load(v + t * 3 * D + p + 4));
      }
    multiply(att, T, T, T, packed, DH, y + h * DH, D);
  }
  W = matrix(D, D, w);
  multiply(y, D, T, D, W, D, hidden, D);
  add_rms(x, hidden, T, D, floats(D));
  linear(x, T, D, FF, hidden);
  gelu(hidden, T * FF);
  linear(hidden, T, FF, D, y);
  add_rms(x, y, T, D, floats(D));
}

/* The scores of all moves for the position in `boards` (mover's side), before keeping the legal ones. */
EXPORT(net_run) void net_run(float self, float other) {
  at = net;
  if (!templates_ready) matrix(T * T, G, templates), templates_ready = 1;
  else at += T * T * 4 + T * T * G;
  embed(self, other);
  for (int i = 0; i < L; i++) layer();
  const float *s = floats(D), *b = floats(D);
  layer_norm(x, T, D, s, b);

  /* From square × to square. */
  static float from[T * D] ALIGNED, to[T * D] ALIGNED;
  multiply(x, D, T, D, matrix(D, D, w), D, from, D);
  multiply(x, D, T, D, matrix(D, D, w), D, to, D);
  for (int p = 0; p < T; p += 8)
    for (int d = 0; d < D; d++)
      for (int i = 0; i < 8; i++) w[p * D + d * 8 + i] = to[(p + i) * D + d] * 0.0625f; /* 1/√256 */
  multiply(from, D, T, D, w, T, logits, T);

  /* Promotions: the pawn's move, and for each piece (queen, rook, bishop, knight) what the square adds. */
  const float *piece = floats(4 * D);
  for (int tf = 0; tf < 8; tf++)
    for (int k = 0; k < 4; k++) {
      v128_t a = f(0);
      for (int d = 0; d < D; d += 4) a = wasm_f32x4_add(a, wasm_f32x4_mul(wasm_v128_load(to + (56 + tf) * D + d), wasm_v128_load(piece + k * D + d)));
      float add = sum4(a) * 16.0f;
      for (int ff = 0; ff < 8; ff++) logits[T * T + (ff * 8 + tf) * 4 + k] = logits[(48 + ff) * T + 56 + tf] + add;
    }
}

/* How much of the file was read by the last run: the whole of it, or the file isn't the one this was built for. */
EXPORT(net_read) int net_read(void) { return at - net; }
