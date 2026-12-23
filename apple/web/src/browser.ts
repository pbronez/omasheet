// The grid in an ordinary browser over the WebAssembly engine, for tests.
import { mount } from "./mount";
import { WasmEngine } from "./wasm";

const file = new URLSearchParams(location.search).get("file") ?? "budget.omx";
const engine = new WasmEngine();
await engine.open(await (await fetch(file)).text());
Object.assign(window, { omasheet: mount(document.getElementById("book")!, engine.call) });
