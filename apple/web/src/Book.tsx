import {
  CompactSelection, DataEditor, GridCellKind,
  type DataEditorRef, type GridCell, type GridColumn, type GridSelection, type Rectangle, type Theme,
} from "@glideapps/glide-data-grid";
import * as React from "react";
import { flushSync } from "react-dom";
import type { At, Backend, BookState, Edited, PickEdit, RefBox } from "./backend";
import { Pages } from "./pages";
import { ScrollTimer } from "./stats";

export interface Options {
  backend: Backend;
  /** Fingers rather than a mouse: bigger rows, and the editor by the keyboard. */
  touch: boolean;
  /** The file has changed: the state after an edit, undo or redo. */
  changed(state: BookState): void;
  /** Whether a cell is being typed in. */
  typing(now: boolean): void;
}
export type Command = "undo" | "redo" | "reload" | "commit" | "bench";
export interface Handle { run(command: Command): Promise<unknown> }

interface Editing {
  at: At; sheet: number; text: string; selection: [number, number];
  /** Where the typing happens. */
  place: "cell" | "bar";
  pick?: { edit: PickEdit; from: At; to: At };
}

const EMPTY: GridSelection = { columns: CompactSelection.empty(), rows: CompactSelection.empty() };
const INKS = ["#2f7de1", "#c2410c", "#7c3aed", "#0f8a5f", "#be185d"];
const selected = ([row, column]: At): GridSelection => ({
  ...EMPTY,
  current: { cell: [column, row], range: { x: column, y: row, width: 1, height: 1 }, rangeStack: [] },
});

export const Book = React.forwardRef<Handle, Options>(function Book(
  { backend, touch, changed, typing }, ref,
) {
  const [state, setState] = React.useState<BookState>();
  const [sheet, setSheet] = React.useState(0);
  const [plot, setPlot] = React.useState<string>();
  const [selection, setSelection] = React.useState<GridSelection>(() => selected([0, 0]));
  const [editing, setEditing] = React.useState<Editing>();
  // What the mouse picks for a formula. The grid measures a drag from its
  // selection, so it must be told, though the cell being typed in stays put.
  const [picked, setPicked] = React.useState<GridSelection>();
  const [refs, setRefs] = React.useState<RefBox[]>([]);
  const [widths, setWidths] = React.useState<Record<string, number>>({});
  const [note, setNote] = React.useState("");
  const [pending, setPending] = React.useState<{ at: At; text: string }>();
  const [box, setBox] = React.useState<Rectangle>();
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);

  const root = React.useRef<HTMLDivElement>(null);
  const grid = React.useRef<DataEditorRef>(null);
  const cellInput = React.useRef<HTMLInputElement>(null);
  const barInput = React.useRef<HTMLInputElement>(null);
  const arrowPicks = React.useRef(false);
  // The latest of each, for answers that arrive later.
  const now = React.useRef({ state, editing, selection });
  now.current = { state, editing, selection };
  const theme = useTheme(root, touch);
  const timer = React.useMemo(() => new ScrollTimer(setNote), []);

  const pages = React.useMemo(
    () => new Pages(backend, sheet, (from, to) => {
      const columns = now.current.state?.sheets[sheet]?.columns.length ?? 0;
      const cells = [];
      for (let r = from; r < to; r++) for (let c = 0; c < columns; c++) cells.push({ cell: [c, r] as const });
      grid.current?.updateCells(cells);
      redraw();
    }),
    [backend, sheet],
  );

  React.useEffect(() => { void backend.state().then(setState); }, [backend]);
  const on = state?.sheets[sheet];

  // ---- Changes

  const lastEdit = React.useRef({ total: 0, engine: 0 });
  // Every change asked for so far, for a save to wait for.
  const changes = React.useRef<Promise<unknown>>(Promise.resolve());
  const change = (act: () => Promise<Edited>) => {
    const done = make(act);
    changes.current = Promise.all([changes.current, done]);
    return done;
  };
  const make = async (act: () => Promise<Edited>) => {
    const start = performance.now();
    try {
      const done = await act();
      if (done.changed) {
        setState(done.state);
        changed(done.state);
        await pages.show(done.state.revision);
        // A hidden window draws no frames, and a save waits for this.
        await Promise.race([new Promise(requestAnimationFrame), new Promise(done => setTimeout(done, 100))]);
        lastEdit.current = { total: performance.now() - start, engine: done.milliseconds };
        const engine = done.milliseconds ? `, ${Math.round(done.milliseconds)} in the engine` : "";
        setNote(`Edit shown after ${Math.round(performance.now() - start)} ms${engine}`);
      }
      return done.changed;
    } catch (e) {
      setNote(String(e instanceof Error ? e.message : e));
      return false;
    } finally {
      setPending(undefined);
    }
  };

  const commit = async (move: At = [0, 0]) => {
    const e = now.current.editing;
    if (!e) return;
    now.current.editing = undefined;
    setEditing(undefined);
    setRefs([]);
    const s = now.current.state?.sheets[e.sheet];
    if (s) {
      const to: At = [
        Math.min(Math.max(e.at[0] + move[0], 0), s.rows - 1),
        Math.min(Math.max(e.at[1] + move[1], 0), s.columns.length - 1),
      ];
      setSelection(selected(to));
      grid.current?.scrollTo(to[1], to[0]);
    }
    if (e.text !== pages.cell(...e.at)?.source) {
      setPending({ at: e.at, text: e.text });
      await change(() => backend.setCell(e.sheet, e.at, e.text));
    }
  };

  // WebKit lets ⌘V through to a page that isn't in a text field only if asked.
  React.useEffect(() => {
    const allow = (e: Event) => { if (root.current?.contains(document.activeElement) && document.activeElement?.tagName !== "INPUT") e.preventDefault(); };
    document.addEventListener("beforepaste", allow);
    return () => document.removeEventListener("beforepaste", allow);
  }, []);

  const paste = ([column, row]: readonly [number, number], values: readonly (readonly string[])[]) => {
    if (on?.readOnly) return setNote(on.readOnly);
    // The engine sets one cell at a time, so a block would be many steps to undo.
    if (values.length !== 1 || values[0]!.length !== 1) return setNote("Only one cell can be pasted for now.");
    void change(() => backend.setCell(sheet, [row, column], values[0]![0]!));
  };

  const cancel = () => {
    setEditing(undefined);
    setRefs([]);
  };

  React.useImperativeHandle(ref, () => ({
    async run(command) {
      if (command === "commit") { await commit(); await changes.current; return; }
      if (command === "reload") {
        cancel();
        const s = await backend.state();
        pages.forget();
        setState(s);
        setSheet(i => Math.min(i, s.sheets.length - 1));
        return pages.show(s.revision);
      }
      if (command === "bench") return bench();
      await change(() => backend[command]());
    },
  }));

  React.useEffect(() => { typing(!!editing); setPicked(undefined); }, [!!editing]);

  /** The same scrolls and edits as `Bench.swift` in the native prototype. */
  const bench = async () => {
    const scroller = root.current!.querySelector(".dvn-scroller")!, frames = 240;
    const result: Record<string, unknown> = { rows: on?.rows, columns: on?.columns.length };
    const middle = (all: number[]) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;
    for (const [name, distance] of [["slow", 0.04], ["fast", 1]] as const) {
      const gaps: number[] = [];
      let last = await new Promise(requestAnimationFrame);
      timer.blanks = 0;
      for (let f = 0; f <= frames; f++) {
        scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * distance * f / frames;
        const now = await new Promise(requestAnimationFrame);
        gaps.push(now - last);
        last = now;
      }
      const period = middle(gaps);
      result["scroll_" + name] = {
        frame_ms_median: period, frame_ms_max: Math.max(...gaps), frames: gaps.length,
        late_frames: gaps.filter(g => g > period * 1.5).length, blank_cells: timer.blanks,
      };
    }
    scroller.scrollTop = 0;
    const totals: number[] = [], engines: number[] = [];
    for (let row = 0; row < 10; row++) {
      const { rows } = await backend.rows(sheet, row, 1);
      if (!rows[0]) break;
      if (!await change(() => backend.setCell(sheet, [row, 0], rows[0]![0]!.source === "1" ? "2" : "1"))) continue;
      totals.push(lastEdit.current.total);
      engines.push(lastEdit.current.engine);
      await change(() => backend.undo());
    }
    return { ...result, edits: totals.length, edit_ms_median: middle(totals), edit_ms_max: Math.max(...totals), edit_engine_ms_median: middle(engines) };
  };

  // ---- Editing

  const edit = (e: Editing) => {
    now.current.editing = e;
    setEditing(e);
    void backend.references(e.text, e.sheet, e.at).then(r => {
      if (now.current.editing?.text === e.text) setRefs(r);
    });
    // Asked ahead, since a key press must be accepted or refused at once.
    void backend.arrowPicks(e.text, e.selection[1]).then(yes => { arrowPicks.current = yes; });
  };

  const begin = (place: Editing["place"], text?: string) => {
    const cell = now.current.selection.current?.cell;
    if (!cell || !on) return;
    if (on.readOnly) return setNote(on.readOnly);
    const at: At = [cell[1], cell[0]];
    const start = text ?? pages.cell(...at)?.source ?? "";
    grid.current?.scrollTo(cell[0], cell[1]);
    setBox(grid.current?.getBounds(cell[0], cell[1]));
    const opened: Editing = { at, sheet, text: start, selection: [start.length, start.length], place: touch ? "bar" : place };
    // iOS opens the keyboard only for a field focused during the tap itself.
    if (touch) flushSync(() => edit(opened)); else edit(opened);
  };

  const active = editing && (editing.place === "cell" ? cellInput : barInput);
  React.useLayoutEffect(() => {
    const input = active?.current;
    if (!input || !editing) return;
    if (document.activeElement !== input) input.focus({ preventScroll: true });
    if (input.selectionStart !== editing.selection[0] || input.selectionEnd !== editing.selection[1]) {
      input.setSelectionRange(...editing.selection);
    }
  }, [editing, active]);

  const picking = !!editing && editing.text.trimStart().startsWith("=") && editing.sheet === sheet;

  // Picks are asked for one after another: a drag sends many.
  const picks = React.useRef(Promise.resolve());
  const pickTo = (from: At, to: At, absolute: boolean) => {
    picks.current = picks.current.then(async () => {
      const e = now.current.editing;
      if (!e) return;
      const same = e.pick && e.pick.from[0] === from[0] && e.pick.from[1] === from[1];
      let made = same || e.pick
        ? await backend.stretch(e.pick!.edit, e.sheet, e.at, from, to, absolute)
        : await backend.pick(e.text, e.selection, e.sheet, e.at, from, absolute);
      if (!e.pick && (from[0] !== to[0] || from[1] !== to[1])) {
        made = await backend.stretch(made, e.sheet, e.at, from, to, absolute);
      }
      if (now.current.editing !== e) return;
      const caret = made.start + made.length;
      edit({ ...e, text: made.text, selection: [caret, caret], pick: { edit: made, from, to } });
    });
  };

  const select = (next: GridSelection) => {
    const current = next.current;
    if (!now.current.editing) return setSelection(next);
    if (!current) return;
    if (!picking) {
      void commit().then(() => setSelection(next));
      return;
    }
    setPicked(next);
    const { x, y, width, height } = current.range;
    const from: At = [current.cell[1], current.cell[0]];
    // The far corner from the cell where the drag began.
    const to: At = [y === from[0] ? y + height - 1 : y, x === from[1] ? x + width - 1 : x];
    pickTo(from, to, false);
  };

  // While a formula is typed the grid must not take the keyboard away: on
  // iPhone and iPad that can close it. The grid focuses its canvas, or a
  // hidden cell in it which is there for VoiceOver.
  React.useEffect(() => {
    const el = root.current?.querySelector(".og-grid");
    if (!editing || !el) return;
    const keep = (e: Event) => e.preventDefault();
    const canvas = el.querySelector("canvas");
    el.addEventListener("mousedown", keep, true);
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) { if (!canvas?.contains(this)) focus.call(this, options); };
    return () => {
      el.removeEventListener("mousedown", keep, true);
      HTMLElement.prototype.focus = focus;
      // Only now, as the grid refuses it while a cell is being typed in.
      if (!touch) grid.current?.focus();
    };
  }, [!!editing]);

  const typed = (input: HTMLInputElement) => {
    if (!editing) return;
    edit({
      ...editing, text: input.value, selection: [input.selectionStart ?? 0, input.selectionEnd ?? 0],
      pick: input.value === editing.text ? editing.pick : undefined,
    });
  };

  const keys = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (!editing || ev.nativeEvent.isComposing) return;
    const go = (act: () => void) => { ev.preventDefault(); ev.stopPropagation(); act(); };
    if (ev.key === "Enter") return go(() => void commit([ev.shiftKey ? -1 : 1, 0]));
    if (ev.key === "Tab") return go(() => void commit([0, ev.shiftKey ? -1 : 1]));
    if (ev.key === "Escape") return go(cancel);
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[ev.key];
    if (!step || !on || ev.altKey || ev.metaKey || ev.ctrlKey) return;
    if (!editing.pick && !(picking && arrowPicks.current)) return;
    go(() => {
      const start = editing.pick?.to ?? editing.at;
      const to: At = [
        Math.min(Math.max(start[0] + step[0], 0), on.rows - 1),
        Math.min(Math.max(start[1] + step[1], 0), on.columns.length - 1),
      ];
      setPicked(undefined);
      pickTo(ev.shiftKey && editing.pick ? editing.pick.from : to, to, false);
      grid.current?.scrollTo(to[1], to[0]);
    });
  };

  const inputProps = {
    type: "text", spellCheck: false, autoCapitalize: "off", autoCorrect: "off", autoComplete: "off",
    enterKeyHint: "done" as const,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => typed(e.currentTarget),
    onSelect: (e: React.SyntheticEvent<HTMLInputElement>) => {
      const i = e.currentTarget;
      if (editing && (i.selectionStart !== editing.selection[0] || i.selectionEnd !== editing.selection[1])) typed(i);
    },
    onKeyDown: keys,
  };

  // ---- The grid

  const columns = React.useMemo<GridColumn[]>(() => (on?.columns ?? []).map((c, i) => {
    const id = `${sheet}/${i}`;
    const longest = [c.name + (c.unit ? ` (${c.unit})` : "") + "mm"];
    for (let r = 0; r < 60; r++) longest.push(pages.cell(r, i)?.text ?? "");
    const chars = Math.min(Math.max(c.width, ...longest.map(t => t.length)), 40);
    return {
      id,
      title: (c.formula ? "ƒ " : "") + c.name + (c.unit ? ` (${c.unit})` : ""),
      width: widths[id] ?? chars * (touch ? 8.5 : 7.5) + 22,
    };
    // Sized once the first rows are here, then left alone.
  }), [on?.columns.map(c => c.name + c.unit + !!c.formula).join(), sheet, widths, touch, !!pages.cell(0, 0)]);

  const content = ([column, row]: readonly [number, number]): GridCell => {
    const cell = pages.cell(row, column);
    if (!cell) {
      timer.blanks++;
      return { kind: GridCellKind.Loading, allowOverlay: false };
    }
    let text = cell.error ? "⚠ " + cell.error : cell.text;
    let ink = cell.error ? theme.error : undefined;
    if (editing && editing.sheet === sheet && editing.at[0] === row && editing.at[1] === column) text = editing.text;
    else if (pending && pending.at[0] === row && pending.at[1] === column) [text, ink] = [pending.text, theme.faint];
    const align = on?.columns[column]?.align;
    return {
      // VoiceOver reads `data`; copying takes what was typed.
      kind: GridCellKind.Text, data: text, displayData: text, copyData: cell.source, allowOverlay: false,
      contentAlign: align === "c" ? "center" : align === "r" || (!align && cell.numeric) ? "right" : "left",
      themeOverride: ink ? { textDark: ink } : on?.columns[column]?.bold ? { baseFontStyle: theme.boldFont } : undefined,
    };
  };

  const seen = (range: Rectangle) => {
    timer.moved();
    if (state) void pages.show(state.revision, range.y, range.y + range.height);
    if (editing) setBox(grid.current?.getBounds(editing.at[1], editing.at[0]));
  };

  if (!state) return <div ref={root} className="og" />;
  const at = selection.current?.cell;
  const shown = at && pages.cell(at[1], at[0]);
  const area = root.current?.getBoundingClientRect();
  const size = touch ? 40 : 28;

  const bar = !plot && (
    <div className="og-bar">
      <span className="og-where">{editing ? "Editing" : on && at ? `${on.columns[at[0]]?.name}, ${at[1]}` : ""}</span>
      <input
        {...inputProps} ref={barInput} aria-label="Cell contents" readOnly={!editing && !!on?.readOnly}
        value={editing ? editing.text : shown?.source ?? ""}
        onFocus={() => { if (!editing) begin("bar"); }}
        onMouseDown={() => { if (editing?.place === "cell") setEditing({ ...editing, place: "bar" }); }}
      />
      {editing && touch && <button aria-label="Cancel" onPointerDown={e => e.preventDefault()} onClick={cancel}>✕</button>}
      {editing && touch && <button aria-label="Accept" onPointerDown={e => e.preventDefault()} onClick={() => void commit()}>✓</button>}
    </div>
  );
  const symbols = editing && touch && (
    <div className="og-keys">
      {["=", "+", "-", "*", "/", "(", ")", "[", "]", ";", "."].map(k => (
        <button key={k} onPointerDown={e => e.preventDefault()} onClick={() => {
          const [a, b] = editing.selection;
          edit({ ...editing, text: editing.text.slice(0, a) + k + editing.text.slice(b), selection: [a + 1, a + 1], pick: undefined });
        }}>{k}</button>
      ))}
    </div>
  );

  return (
    <div ref={root} className={"og" + (touch ? " og-touch" : "")}>
      {!touch && bar}
      {/* The grid doesn't take the keyboard when its selected cell is clicked. */}
      <div className="og-grid" onMouseUp={() => { if (!touch && !now.current.editing) grid.current?.focus(); }}>
        {plot ? <Plot key={plot} backend={backend} name={plot} revision={state.revision} /> : on && (
          <DataEditor
            key={sheet} ref={grid} width="100%" height="100%"
            columns={columns} rows={on.rows} getCellContent={content}
            gridSelection={editing && picked || selection} onGridSelectionChange={select}
            onVisibleRegionChanged={seen}
            onColumnResize={(c, width) => setWidths(w => ({ ...w, [c.id!]: width }))}
            // With a mouse, a click on the selected cell only selects it, as in other spreadsheets.
            cellActivationBehavior={touch ? "second-click" : "double-click"}
            onPaste={(to, values) => { paste(to, values); return false; }}
            onCellActivated={() => { if (!editing) begin("cell"); }}
            onKeyDown={e => {
              if (editing) return;
              if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey)) {
                e.cancel(); e.preventDefault();
                return void change(() => e.shiftKey ? backend.redo() : backend.undo());
              }
              if (e.metaKey || e.ctrlKey) return;
              if (e.key === "Backspace" || e.key === "Delete") {
                e.cancel();
                if (at && !on.readOnly) void change(() => backend.setCell(sheet, [at[1], at[0]], ""));
              } else if (e.key.length === 1 && !e.altKey) {
                e.cancel(); e.preventDefault(); begin("cell", e.key);
              }
            }}
            highlightRegions={editing?.sheet === sheet ? refs.filter(r => !r.otherSheet).map((r, i) => ({
              color: INKS[i % INKS.length] + "33", style: "solid" as const,
              range: { x: r.left, y: r.top, width: r.right - r.left + 1, height: r.bottom - r.top + 1 },
            })) : undefined}
            rangeSelect={touch && !picking ? "cell" : "rect"} columnSelect="none" rowSelect="none"
            rowMarkers={{ kind: "number", startIndex: 0 }} freezeColumns={touch ? 0 : 1}
            rowHeight={size} headerHeight={size + 4} smoothScrollX smoothScrollY
            theme={theme.glide} getCellsForSelection
            experimental={{ kineticScrollPerfHack: true }}
          />
        )}
        {editing?.place === "cell" && editing.sheet === sheet && box && area && (
          <input
            {...inputProps} ref={cellInput} className="og-cell" aria-label="Cell" value={editing.text}
            style={{
              left: box.x - area.left, top: box.y - area.top - (root.current!.querySelector(".og-grid") as HTMLElement).offsetTop,
              height: box.height + 1, minWidth: box.width + 1, width: `${editing.text.length + 3}ch`,
            }}
          />
        )}
      </div>
      <div className="og-tabs">
        {state.sheets.map((s, i) => (
          <button key={s.name} aria-pressed={!plot && i === sheet} onClick={() => {
            void commit(); setPlot(undefined);
            if (i !== sheet) { setSheet(i); setSelection(selected([0, 0])); }
            if (!touch) requestAnimationFrame(() => grid.current?.focus());
          }}>{s.name}</button>
        ))}
        {state.plots.map(p => (
          <button key={p} aria-pressed={plot === p} onClick={() => { void commit(); setPlot(p); }}>Plot: {p}</button>
        ))}
        <span className={"og-note" + (shown?.error ? " og-error" : "")} role="status">{(!plot && shown?.error) || note}</span>
      </div>
      {touch && symbols}
      {touch && bar}
    </div>
  );
});

function Plot({ backend, name, revision }: { backend: Backend; name: string; revision: number }) {
  const el = React.useRef<HTMLDivElement>(null);
  const [svg, setSvg] = React.useState("");
  const [problem, setProblem] = React.useState("");
  const [size, setSize] = React.useState<[number, number]>();
  React.useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize([Math.floor(e.contentRect.width), Math.floor(e.contentRect.height)]));
    watch.observe(el.current!);
    return () => watch.disconnect();
  }, []);
  React.useEffect(() => {
    if (!size) return;
    let old = false;
    backend.plot(name, ...size, getComputedStyle(el.current!).color)
      .then(s => { if (!old) { setSvg(s); setProblem(""); } }, e => { if (!old) { setSvg(""); setProblem(String(e instanceof Error ? e.message : e)); } });
    return () => { old = true; };
  }, [backend, name, revision, size?.join()]);
  // Shown as an image, so nothing in the drawing can run in the page.
  return <div ref={el} className="og-plot">{problem || svg && <img alt={`Plot ${name}`} src={"data:image/svg+xml," + encodeURIComponent(svg)} />}</div>;
}

/** The grid draws on a canvas, so it needs the page's colors as values. */
function useTheme(root: React.RefObject<HTMLElement | null>, touch: boolean) {
  const [count, bump] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    bump();
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", bump);
    const watch = new MutationObserver(bump);
    watch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => { dark.removeEventListener("change", bump); watch.disconnect(); };
  }, []);
  return React.useMemo(() => {
    const css = root.current && getComputedStyle(root.current);
    const get = (name: string, or: string) => css?.getPropertyValue("--og-" + name).trim() || or;
    const font = get("font", "system-ui, sans-serif"), px = touch ? 16 : 13;
    const glide: Partial<Theme> = {
      accentColor: get("accent", "#2f7de1"), accentLight: get("accent-soft", "#2f7de122"),
      bgCell: get("bg", "#fff"), bgHeader: get("bg-head", "#f5f5f5"),
      bgHeaderHasFocus: get("bg-head", "#f5f5f5"), bgHeaderHovered: get("bg-head", "#f5f5f5"),
      textDark: get("ink", "#222"), textMedium: get("faint", "#777"), textLight: get("faint", "#777"),
      textHeader: get("ink", "#222"), textHeaderSelected: get("ink", "#222"),
      borderColor: get("line", "#e2e2e2"), horizontalBorderColor: get("line", "#e2e2e2"),
      fontFamily: font, baseFontStyle: `${px}px`, headerFontStyle: `600 ${px}px`, markerFontStyle: `${px - 3}px`,
      editorFontSize: `${px}px`,
    };
    return { glide, error: get("error", "#c0392b"), faint: get("faint", "#777"), boldFont: `600 ${px}px` };
  }, [count, touch]);
}
