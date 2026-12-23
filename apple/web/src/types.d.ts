declare module "worker-code" { const code: string; export default code; }
declare module "*.wasm" { const bytes: Uint8Array<ArrayBuffer>; export default bytes; }
