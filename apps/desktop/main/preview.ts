// Preview pane next to the terminal (#15): shows a local server a CLI session
// started (http://localhost:3000 and the like) inside the app.
//
// It is a separate WebContentsView owned by the main process, laid over the
// space the renderer leaves for it. The page gets no Node, no preload and its
// own in-memory session (no cookies or sign-ins shared with anything), every
// permission request is refused, downloads are cancelled, and only local
// addresses load here: any other link opens in the system browser.
import { BrowserWindow, session, shell, WebContentsView, type IpcMainEvent, type IpcMainInvokeEvent, ipcMain } from "electron";
import { IPC, type PreviewBounds, type PreviewState } from "../shared/api";
import { isLocalUrl, previewUrl } from "../shared/preview-url";
import { isWebUrl } from "./url";

const PARTITION = "kitroom-preview"; // no "persist:" prefix: kept in memory only

let view: WebContentsView | null = null;
let host: BrowserWindow | null = null;
let shown = false;
let lastError: string | undefined;

function state(): PreviewState {
  const wc = view?.webContents;
  if (!wc || wc.isDestroyed()) return { url: "", title: "", canGoBack: false, canGoForward: false, loading: false };
  return {
    url: wc.getURL(),
    title: wc.getTitle(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    ...(lastError ? { error: lastError } : {}),
  };
}

function sendState(): void {
  if (host && !host.isDestroyed()) host.webContents.send(IPC.previewState, state());
}

/** Opens a non-local link outside the app (http/https only). */
function outside(url: string): void {
  if (isWebUrl(url)) void shell.openExternal(url);
}

function hardenSession(): void {
  const s = session.fromPartition(PARTITION);
  s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  s.setPermissionCheckHandler(() => false);
  s.on("will-download", (event) => event.preventDefault());
}

function ensureView(win: BrowserWindow): WebContentsView {
  if (view && host === win && !view.webContents.isDestroyed()) return view;
  hardenSession();
  view = new WebContentsView({
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
  });
  host = win;
  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (isLocalUrl(url)) void wc.loadURL(url);
    else outside(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (event, url) => {
    if (isLocalUrl(url)) return;
    event.preventDefault();
    outside(url);
  });
  wc.on("will-redirect", (event, url) => {
    if (isLocalUrl(url)) return;
    event.preventDefault();
    lastError = url;
    sendState();
  });
  wc.on("did-start-loading", () => {
    lastError = undefined;
    sendState();
  });
  for (const e of ["did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"] as const) wc.on(e as "did-stop-loading", sendState);
  wc.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: aborted (a new navigation)
    lastError = `${desc} (${url})`;
    sendState();
  });
  win.on("closed", () => {
    if (host === win) {
      view = null;
      host = null;
      shown = false;
    }
  });
  return view;
}

function place(win: BrowserWindow, bounds: PreviewBounds | null): void {
  if (!view || host !== win) return;
  if (!bounds) {
    if (shown) win.contentView.removeChildView(view);
    shown = false;
    return;
  }
  // The renderer measures in CSS pixels; the view is placed in window DIPs.
  const z = win.webContents.getZoomFactor();
  view.setBounds({
    x: Math.round(bounds.x * z),
    y: Math.round(bounds.y * z),
    width: Math.max(0, Math.round(bounds.width * z)),
    height: Math.max(0, Math.round(bounds.height * z)),
  });
  if (!shown) win.contentView.addChildView(view);
  shown = true;
}

export function registerPreviewIpc(trusted: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean): void {
  const windowOf = (event: IpcMainEvent | IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender);

  ipcMain.handle(IPC.previewOpen, async (event, input: unknown) => {
    if (!trusted(event)) throw new Error("untrusted sender");
    const win = windowOf(event);
    if (!win) throw new Error("no window");
    const url = typeof input === "string" ? previewUrl(input) : null;
    if (!url) throw new Error("Only this computer's own servers open here, e.g. localhost:3000. Other sites open in your browser.");
    const v = ensureView(win);
    lastError = undefined;
    v.webContents.loadURL(url).catch(() => undefined); // failures arrive as did-fail-load
    return state();
  });
  ipcMain.on(IPC.previewBounds, (event, bounds: unknown) => {
    if (!trusted(event)) return;
    const win = windowOf(event);
    if (!win) return;
    const b = bounds as PreviewBounds | null;
    const ok = b && [b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n));
    place(win, ok ? b : null);
  });
  ipcMain.on(IPC.previewAction, (event, action: unknown) => {
    if (!trusted(event) || !view || host !== windowOf(event)) return;
    const wc = view.webContents;
    if (action === "back" && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === "forward" && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === "reload") wc.reload();
    else if (action === "stop") wc.stop();
    else if (action === "external" && isLocalUrl(wc.getURL())) void shell.openExternal(wc.getURL());
    else if (action === "devtools") wc.openDevTools({ mode: "detach" });
  });
  ipcMain.handle(IPC.previewGetState, (event) => {
    if (!trusted(event)) throw new Error("untrusted sender");
    return state();
  });
}
