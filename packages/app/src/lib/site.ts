/**
 * Where this copy of the site lives. Self-hosted copies show their own address in the install
 * command, QR codes and pairing command. The relay rewrites OFFICIAL in the prerendered home page
 * and install.sh the same way, so hydration sees matching text.
 */
const OFFICIAL = 'https://www.niuwancheng.cn/dsh';
const here = typeof window === 'undefined' ? OFFICIAL : `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}`;

export const IS_OFFICIAL = here === OFFICIAL;
export const SITE_URL = `${here}/`;
export const SITE_LABEL = SITE_URL.replace(/^https?:\/\//, '');
export const INSTALL_COMMAND = `curl -fsSL ${here}/install.sh | bash`;
export const INSTALL_COMMAND_WINDOWS = `irm ${here}/install.ps1 | iex`;
/** The official Android app; it can be pointed at any server. */
export const OFFICIAL_APK = `${OFFICIAL}/download/dsh-mobile.apk`;

/** `/mobile pair <code>`; the plugin defaults to the official server, so other servers are named. */
export const pairCommand = (code: string) => `/mobile pair ${code}${IS_OFFICIAL ? '' : ` ${SITE_URL}`}`;

/** Copy text; falls back to a selection where the Clipboard API is missing (plain HTTP on a LAN). */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('copy failed');
}
