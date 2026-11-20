import { ask } from "@tauri-apps/plugin-dialog";

/**
 * 写操作前的明确确认。
 *
 * **不要用 `window.confirm`。** 打包后的 macOS WKWebView 里，wry 的
 * `WKUIDelegate` 只实现了 windowWillClose / 打开文件面板 / 媒体权限三项，
 * 没有实现 `runJavaScriptConfirmPanel`；WebKit 对未实现的 confirm 会静默按
 * "确定"返回 true，用户根本看不到对话框。这已在打包应用里实测确认：
 * 点击"切换"后配置立即被改写，没有任何确认窗口。
 *
 * 改用 Tauri dialog 插件，它会弹出真正的原生对话框，并由用户显式点击。
 * 返回 false 表示用户取消，调用方必须直接返回、不做任何写入。
 */
export async function confirmWrite(
  message: string,
  options: { title?: string; okLabel?: string; cancelLabel?: string } = {},
): Promise<boolean> {
  return ask(message, {
    title: options.title ?? "确认执行",
    kind: "warning",
    okLabel: options.okLabel ?? "执行",
    cancelLabel: options.cancelLabel ?? "取消",
  });
}
