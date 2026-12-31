/**
 * A dockable workspace like ChessMonitor Studio, built on dockview: every pane is a tab you can drag
 * next to another (tabs), onto a pane's edge (a new row or column), or out to float; panes resize by
 * dragging their borders; "+" on any pane adds a panel there; × closes one; right-click a tab to
 * maximize or float it. The layout is saved per device. Generic — the builder and game review use it.
 *
 * A narrow window (half a computer screen, a tablet held upright) keeps a layout of its own, saved
 * apart from the full-width one: the board and two or three panes beside or under it, so the page
 * never scrolls. Going from one width to the other swaps the layouts.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  DockviewDefaultTab,
  DockviewReact,
  themeDark,
  type DockviewApi,
  type DockviewPanelApi,
  type IDockviewHeaderActionsProps,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
  type IWatermarkPanelProps,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { useMediaQuery } from '../hooks';
import { studioReady } from '../lib/studioReveal';
import { PANE_ICONS } from './paneIcons';

/** Below this width the studio uses its narrow layout (too narrow for three columns). */
export const NARROW_STUDIO_QUERY = '(max-width: 1099px)';

/** A kind of panel the workspace can show. */
export interface StudioPanelDef {
  type: string;
  title: string;
  /** Several of these can be open at once (e.g. explorers). */
  multiple?: boolean;
  /** One fixed height, sized to its content when it appears (while it's alone in its pane). */
  fitHeight?: boolean;
  /**
   * For a kind of panel added after layouts were saved: the first time a saved layout opens without
   * it, it's added as a tab beside this kind of panel, or the first of these that's open (once — close
   * it and it stays closed). With none of them open it isn't added (it's in the + menu): a pane of its
   * own would take room from the others, the board's too.
   */
  joins?: string | string[];
  /**
   * Kinds of panel this one took the place of: in a saved layout they're closed, and this one is
   * opened where the first of them was (if it isn't open already).
   */
  absorbs?: string[];
  /**
   * Drawn only while it's in sight: a pane behind another tab in its group (the builder's Overview and Chapters)
   * isn't in the page, but it used to be drawn all the same, again at every change, and the Overview is a whole
   * page. (Shown again, it's drawn afresh.) Without it a pane stays drawn behind its tab, as for an engine or
   * a review that keeps working there.
   */
  whileVisible?: boolean;
  render: (api: DockviewPanelApi) => ReactNode;
}

interface StudioCtx {
  defs: Map<string, StudioPanelDef>;
}
const Ctx = createContext<StudioCtx>({ defs: new Map() });

/** Add a panel of `type` (into `group`, or beside the active one); single-instance panels are just focused. */
function addPanel(api: DockviewApi, def: StudioPanelDef, group?: IDockviewHeaderActionsProps['group']) {
  if (!def.multiple) {
    const open = api.getPanel(def.type);
    if (open) {
      open.api.setActive();
      return;
    }
  }
  let id = def.type;
  for (let n = 2; api.getPanel(id); n++) id = `${def.type}-${n}`;
  // Panel ids are the kind, then kind-2, kind-3… (params aren't readable straight after a restore).
  const count = api.panels.filter((p) => p.id === def.type || p.id.startsWith(`${def.type}-`)).length;
  api.addPanel({
    id,
    component: 'panel',
    title: count ? `${def.title} ${count + 1}` : def.title,
    params: { type: def.type },
    ...(group ? { position: { referenceGroup: group } } : api.activeGroup ? { position: { referenceGroup: api.activeGroup } } : {}),
  });
}

/** A fixed pane is measured for this long after it appears (its content settles), then stays that height. */
const SETTLE_MS = 2000;

function PanelBody({ api, params }: IDockviewPanelProps<{ type: string }>) {
  const { defs } = useContext(Ctx);
  const def = defs.get(params.type);
  const inner = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => api.isVisible);
  useEffect(() => {
    setVisible(api.isVisible);
    const sub = api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => sub.dispose();
  }, [api]);

  // A fitHeight pane (Stockfish, Coverage) is one height, whatever the position: sized to its content
  // once — the tallest it gets in the first moments, tab bar included — then fixed (it can't be dragged
  // either), while it's alone in its group. Content that doesn't fit scrolls inside it. It's sized again when
  // the content says it takes another height for good now (its data-fit changed: Stockfish's lines or Maia's row).
  useLayoutEffect(() => {
    const el = inner.current;
    if (!def?.fitHeight || !el) return;
    let tallest = 0;
    let locked = false;
    const free = () => api.group?.api.setConstraints({ minimumHeight: 0, maximumHeight: Number.MAX_SAFE_INTEGER });
    const fix = () => {
      const group = api.group;
      if (group.panels.length !== 1) return free();
      // The tab bar, as it stands on the page: the pane's own numbers have it only once it has been laid out, and the panes
      // under it moved by that much two seconds later.
      const chrome = el.closest('.dv-groupview')?.querySelector<HTMLElement>('.dv-tabs-and-actions-container')?.offsetHeight ?? Math.max(0, group.api.height - api.height);
      const h = tallest + chrome + 2;
      group.api.setConstraints({ minimumHeight: h, maximumHeight: h });
      group.api.setSize({ height: h });
    };
    const measure = () => {
      if (locked) return;
      // (What's open only for a moment, like Stockfish's settings, isn't counted.)
      const passing = [...el.querySelectorAll<HTMLElement>('[data-passing]')];
      for (const p of passing) p.style.display = 'none';
      const content = el.scrollHeight;
      for (const p of passing) p.style.display = '';
      if (content > tallest) {
        tallest = content;
        fix();
      }
    };
    const ro = new ResizeObserver(measure);
    let timer: ReturnType<typeof setTimeout>;
    const start = () => {
      clearTimeout(timer);
      tallest = 0;
      locked = false;
      ro.observe(el);
      timer = setTimeout(() => {
        locked = true;
        ro.disconnect();
        if (tallest > 0) fix();
      }, SETTLE_MS);
      measure();
    };
    const refit = new MutationObserver(start);
    refit.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-fit'] });
    // Joining or leaving a group of tabs: fixed only on its own.
    const subs = [api.onDidGroupChange(() => (tallest > 0 ? fix() : undefined))].filter(Boolean) as { dispose(): void }[];
    start();
    return () => {
      ro.disconnect();
      refit.disconnect();
      clearTimeout(timer);
      subs.forEach((x) => x.dispose());
      free();
    };
  }, [api, def?.fitHeight]);

  if (!def) return <div className="studio-missing muted small">This panel isn't available here.</div>;
  return (
    <div
      className="studio-body"
      ref={(el) => {
        // In-panel controls (e.g. the board's Fit button) find their pane through this.
        if (el) (el as HTMLElement & { __dvPanelApi?: DockviewPanelApi }).__dvPanelApi = api;
      }}
    >
      <div ref={inner} className="studio-inner">
        {(visible || !def.whileVisible) && def.render(api)}
      </div>
    </div>
  );
}

function AddMenu({ containerApi, group }: IDockviewHeaderActionsProps) {
  const { defs } = useContext(Ctx);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="studio-actions" ref={box}>
      <button className="studio-add" title="Add a panel here" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        +
      </button>
      {open && (
        <div className="studio-menu">
          {[...defs.values()].map((d) => {
            const isOpen = !d.multiple && !!containerApi.getPanel(d.type);
            return (
              <button
                key={d.type}
                onClick={() => {
                  addPanel(containerApi, d, group);
                  setOpen(false);
                }}
              >
                {d.title}
                {isOpen && <span className="muted"> · open</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Watermark({ containerApi }: IWatermarkPanelProps) {
  const { defs } = useContext(Ctx);
  return (
    <div className="studio-watermark">
      <div className="muted">Everything is closed. Add a panel:</div>
      <div className="row">
        {[...defs.values()].map((d) => (
          <button key={d.type} className="small" onClick={() => addPanel(containerApi, d)}>
            {d.title}
          </button>
        ))}
      </div>
    </div>
  );
}

const components = { panel: PanelBody };

/** A pane's tab: its icon in the pane's color (as on the phone's tabs and the Repertoire tab's views), then dockview's own tab. */
/** (One and the same each time: with a new one the panes were all laid out again at every move.) */
const tabMenu = (): ('maximize' | 'float' | 'separator' | 'close' | 'closeOthers')[] => ['maximize', 'float', 'separator', 'close', 'closeOthers'];

function PaneTab(props: IDockviewPanelHeaderProps<{ type?: string }>) {
  const kind = props.params?.type ?? '';
  return (
    <div className={`pane-tab k-${kind}`}>
      {PANE_ICONS[kind] && <span className="pane-tab-icon">{PANE_ICONS[kind]}</span>}
      <DockviewDefaultTab {...props} />
    </div>
  );
}

interface StudioProps {
  /** Where the layout is saved (per device; the narrow layout under this plus ":narrow"). */
  storageKey: string;
  /** Nothing saved there yet: the layout saved here is the start, without the panels this page doesn't have. */
  startFrom?: string;
  panels: StudioPanelDef[];
  /** Builds the starting layout (also used by Reset); `narrow`: for a narrow window. */
  defaultLayout: (api: DockviewApi, narrow: boolean) => void;
  /** Change this number to reset to the default layout. */
  resetSignal?: number;
  /** The kind of panel in front of its group when it opens, whatever was in front last time. */
  front?: string;
}

export function Studio(props: StudioProps) {
  const narrow = useMediaQuery(NARROW_STUDIO_QUERY);
  return <StudioDock key={narrow ? 'narrow' : 'wide'} {...props} narrow={narrow} storageKey={narrow ? `${props.storageKey}:narrow` : props.storageKey} startFrom={props.startFrom && narrow ? `${props.startFrom}:narrow` : props.startFrom} />;
}

function StudioDock({ storageKey, startFrom, panels, defaultLayout, resetSignal = 0, narrow, front }: StudioProps & { narrow: boolean }) {
  const apiRef = useRef<DockviewApi | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Saving waits a moment after the last change and then looks at the workspace as it is: when the
  // builder is left, dockview removes every panel, so by then there's nothing to save — that's never
  // recorded as you closing everything.
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      studioReady(storageKey, undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const defs = new Map(panels.map((p) => [p.type, p]));

  const reset = () => {
    const api = apiRef.current;
    if (!api) return;
    api.clear();
    defaultLayout(api, narrow);
  };

  // Reset only when the number actually changes (not on mount, nor React re-running effects).
  const lastReset = useRef(resetSignal);
  useEffect(() => {
    if (resetSignal === lastReset.current) return;
    lastReset.current = resetSignal;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* storage unavailable */
    }
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  // Which kinds of panel this device's saved layout has been offered, so newly added kinds show up
  // once in layouts saved before they existed (see StudioPanelDef.joins).
  const kindsKey = `${storageKey}:kinds`;
  const offered = (): string[] | undefined => {
    try {
      return JSON.parse(localStorage.getItem(kindsKey) ?? 'null') ?? undefined;
    } catch {
      return undefined;
    }
  };
  const rememberKinds = () => {
    try {
      localStorage.setItem(kindsKey, JSON.stringify(panels.map((p) => p.type)));
    } catch {
      /* storage unavailable */
    }
  };
  const addNewKinds = (api: DockviewApi) => {
    const known = offered();
    for (const def of panels) {
      if (!def.joins || known?.includes(def.type) || api.getPanel(def.type)) continue;
      const beside = (Array.isArray(def.joins) ? def.joins : [def.joins]).map((k) => api.getPanel(k)).find((p) => !!p);
      if (!beside) continue;
      api.addPanel({
        id: def.type,
        component: 'panel',
        title: def.title,
        params: { type: def.type },
        inactive: true,
        position: { referencePanel: beside.id, direction: 'within' },
      });
    }
  };

  // Panels merged into another kind, and renamed ones, in a layout saved before the change.
  const migrate = (api: DockviewApi) => {
    for (const def of panels) {
      const old = api.panels.filter((p) => def.absorbs?.includes(p.id));
      if (!old.length) continue;
      if (!api.getPanel(def.type))
        api.addPanel({ id: def.type, component: 'panel', title: def.title, params: { type: def.type }, position: { referencePanel: old[0].id, direction: 'within' } });
      for (const p of old) api.removePanel(p);
      api.getPanel(def.type)?.api.setActive();
    }
    for (const p of api.panels) {
      const def = defs.get(p.id);
      if (def && p.title !== def.title) p.api.setTitle(def.title);
    }
  };

  return (
    <Ctx.Provider value={{ defs }}>
      <DockviewReact
        className="studio-dock"
        theme={themeDark}
        components={components}
        defaultTabComponent={PaneTab}
        rightHeaderActionsComponent={AddMenu}
        watermarkComponent={Watermark}
        getTabContextMenuItems={tabMenu}
        onReady={({ api }) => {
          apiRef.current = api;
          let restored = false;
          try {
            const own = localStorage.getItem(storageKey);
            const saved = own ?? (startFrom ? localStorage.getItem(startFrom) : null);
            if (saved) {
              api.fromJSON(JSON.parse(saved));
              if (!own) for (const p of [...api.panels]) if (!defs.has(p.id.replace(/-\d+$/, ''))) api.removePanel(p);
              // (A panel of a kind that no longer exists just says so; you can close it.)
              restored = api.panels.length > 0;
            }
          } catch (e) {
            console.warn('Studio: could not restore the saved layout', e); // fall back to the default
            api.clear();
          }
          if (!restored) defaultLayout(api, narrow);
          else {
            migrate(api);
            addNewKinds(api);
          }
          rememberKinds();
          if (front) api.getPanel(front)?.api.setActive();
          // (A pane asked to the front while this studio was opening: e.g. the Board, after "Add a move".)
          studioReady(storageKey, api);
          api.onDidLayoutChange(() => {
            clearTimeout(saveTimer.current);
            saveTimer.current = setTimeout(() => {
              if (!api.panels.length) return; // torn down, or everything closed: keep the last real layout
              try {
                localStorage.setItem(storageKey, JSON.stringify(api.toJSON()));
              } catch {
                /* storage unavailable: the layout just isn't remembered */
              }
            }, 300);
          });
        }}
      />
    </Ctx.Provider>
  );
}
