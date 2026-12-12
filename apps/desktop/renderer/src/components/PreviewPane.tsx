import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PreviewState } from "../../../shared/api";
import { previewUrl } from "../../../shared/preview-url";
import { errorText } from "../format";
import { useT } from "../i18n";

const EMPTY: PreviewState = { url: "", title: "", canGoBack: false, canGoForward: false, loading: false };

/**
 * Preview pane next to the terminal (#15). The page itself is a separate view
 * the main process lays over `slot`; this component only draws the address bar
 * and tells the main process where the slot is (or that it is hidden).
 */
export function PreviewPane({ shown, request, onClose }: { shown: boolean; request: { url: string; seq: number } | null; onClose(): void }) {
  const t = useT();
  const slot = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PreviewState>(EMPTY);
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.kitroom.previewGetState().then((s) => {
      setState(s);
      if (s.url) setAddress(s.url);
    });
    return window.kitroom.onPreviewState((s) => {
      setState(s);
      setAddress((a) => (document.activeElement?.id === "preview-address" ? a : s.url));
    });
  }, []);

  const go = async (input: string) => {
    setError(null);
    if (!previewUrl(input)) {
      setError(t("preview.localOnly"));
      return;
    }
    try {
      const s = await window.kitroom.previewOpen(input);
      setState(s);
      setAddress(previewUrl(input)!);
      if (document.activeElement?.id === "preview-address") (document.activeElement as HTMLElement).blur();
    } catch (e) {
      setError(errorText(e));
    }
  };

  // A link clicked in the terminal.
  useEffect(() => {
    if (request) void go(request.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.seq]);

  const hasPage = Boolean(state.url) && !state.error;
  const showView = shown && hasPage;

  // Keep the native view on top of the slot while a page is shown; hide it otherwise
  // (it would cover the messages drawn here).
  useLayoutEffect(() => {
    const el = slot.current;
    if (!showView || !el) {
      window.kitroom.previewBounds(null);
      return;
    }
    const send = () => {
      const r = el.getBoundingClientRect();
      window.kitroom.previewBounds(r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
    };
    send();
    const observer = new ResizeObserver(send);
    observer.observe(el);
    window.addEventListener("resize", send);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", send);
      window.kitroom.previewBounds(null);
    };
  }, [showView]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-neutral-800">
      <form
        className="flex items-center gap-1 border-b border-neutral-800 px-2 py-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void go(address);
        }}
      >
        <NavButton label={t("preview.back")} disabled={!state.canGoBack} onClick={() => window.kitroom.previewAction("back")}>
          ←
        </NavButton>
        <NavButton label={t("preview.forward")} disabled={!state.canGoForward} onClick={() => window.kitroom.previewAction("forward")}>
          →
        </NavButton>
        <NavButton
          label={state.loading ? t("preview.stop") : t("preview.reload")}
          disabled={!state.url}
          onClick={() => window.kitroom.previewAction(state.loading ? "stop" : "reload")}
        >
          {state.loading ? "×" : "↻"}
        </NavButton>
        <input
          id="preview-address"
          className="input min-w-0 flex-1 py-1 font-mono text-xs"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder={t("preview.placeholder")}
          aria-label={t("preview.address")}
          spellCheck={false}
        />
        <NavButton label={t("preview.external")} disabled={!state.url} onClick={() => window.kitroom.previewAction("external")}>
          ↗
        </NavButton>
        <NavButton label={t("preview.devtools")} disabled={!state.url} onClick={() => window.kitroom.previewAction("devtools")}>
          {"</>"}
        </NavButton>
        <NavButton label={t("action.close")} onClick={onClose}>
          ✕
        </NavButton>
      </form>
      {(error || state.error) && <p className="border-b border-neutral-800 px-3 py-1.5 text-xs text-red-300">{error ?? t("preview.failed", { error: state.error! })}</p>}
      <div ref={slot} className="relative min-h-0 flex-1 bg-white">
        {!hasPage && (
          <div className="absolute inset-0 flex items-center justify-center bg-neutral-950 px-8 text-center text-xs leading-relaxed text-neutral-500">
            {t("preview.empty")}
          </div>
        )}
      </div>
    </div>
  );
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded px-1.5 py-0.5 text-sm text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-30"
    >
      {children}
    </button>
  );
}
