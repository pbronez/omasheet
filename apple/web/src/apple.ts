// The page inside the Swift app. Requests go to Swift, which passes them to the
// full engine. Swift calls `omasheet.run("undo")` and the like for its menus.
import { mount } from "./mount";

declare global {
  interface Window {
    webkit: { messageHandlers: Record<"engine" | "changed" | "typing", { postMessage(message: string): Promise<string> }> };
    omasheet: ReturnType<typeof mount>;
  }
}

const { engine, changed, typing } = window.webkit.messageHandlers;
window.omasheet = mount(document.getElementById("book")!, request => engine.postMessage(request), {
  changed: state => void changed.postMessage(JSON.stringify({ canUndo: state.canUndo, canRedo: state.canRedo })),
  typing: now => void typing.postMessage(String(now)),
});
