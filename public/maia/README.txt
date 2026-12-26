Maia-3 5M, as Tabiya uses it

What it is: a neural network that predicts the move a human of a given rating plays in a chess position.
Made by the CSSLab at the University of Toronto (the Maia Chess project).
Paper: "Chessformer", ICLR 2026, https://arxiv.org/abs/2605.19091
Weights: https://huggingface.co/UofTCSSLab/Maia3-5M (maia3-5m.pt)
License: GNU General Public License v3.0, in LICENSE.txt beside this file. It comes with no warranty.

What Tabiya changed, in December 2026 (scripts/fetch-maia.mjs, run when the app is built):
- only the parts that predict the move are kept (not the ones for the result of the game and the reply);
- the matrices' numbers are 8-bit ones with a scale per row, not 32-bit ones.
The file it makes is maia3-5m-q8-1.bin. On 4,800 positions from Lichess games it gives the same likeliest move as
the original in 99 of 100.

The program that runs it in the browser is Tabiya's own: scripts/maia/maia.c, built into src/workers/maia.wasm by
scripts/maia/build.sh. The source is in Tabiya's repository, linked in the app under Settings, Data, About & credits:
https://github.com/oxagonal/chess
