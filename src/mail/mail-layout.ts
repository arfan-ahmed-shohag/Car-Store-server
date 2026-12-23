import { BRAND, LOGO_CID } from '../common/brand';
import { escapeHtml } from '../common/html';

const C = BRAND.colors;
const FONT = "'Jost','Segoe UI',Arial,Helvetica,sans-serif";

export interface EmailContent {
  /** The grey preview line inboxes show next to the subject. */
  preheader: string;
  /** Small orange label above the heading, e.g. "Order AS-1042". */
  eyebrow?: string;
  heading: string;
  /** Body HTML. Build it with the helpers below, which escape their text. */
  body: string;
  cta?: { label: string; href: string };
  /** Why this email was sent, in the footer. */
  reason: string;
  clientUrl: string;
}

export const emailParagraph = (text: string, muted = false) =>
  `<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:${muted ? C.muted : '#4d4640'}">${escapeHtml(text)}</p>`;

/** A cream panel with a small uppercase title, like the summary boxes on the site. */
export const emailPanel = (title: string, inner: string) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border:1px solid ${C.border};border-radius:10px;background:${C.cream}">
  <tr><td style="padding:16px 18px 4px;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;color:${C.muted}">${escapeHtml(title)}</td></tr>
  <tr><td style="padding:4px 18px 16px">${inner}</td></tr>
</table>`;

/**
 * The order's stages as four steps, like the timeline on the order page. `reached` is the
 * index of the last completed step (0 placed, 1 confirmed, 2 on the way, 3 delivered).
 */
export function emailProgress(reached: number) {
  const steps = ['Placed', 'Confirmed', 'On the way', 'Delivered'];
  const cells = steps
    .map((label, index) => {
      const done = index <= reached;
      return `<td width="25%" style="padding:0 3px;vertical-align:top">
        <div style="height:4px;border-radius:4px;background:${done ? C.brand : C.border}"></div>
        <div style="padding-top:8px;font-size:12px;line-height:1.4;font-weight:${index === reached ? 600 : 400};color:${done ? C.text : C.muted}">${escapeHtml(label)}</div>
      </td>`;
    })
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px"><tr>${cells}</tr></table>`;
}

/** The shared frame: logo header, white card, orange button and a dark footer like the site's. */
export function renderEmail(content: EmailContent): string {
  const { clientUrl } = content;
  const link = (path: string, label: string) =>
    `<a href="${escapeHtml(clientUrl + path)}" style="color:#f4efe9;text-decoration:none">${escapeHtml(label)}</a>`;
  const button = content.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px"><tr>
        <td style="border-radius:6px;background:${C.brand}">
          <a href="${escapeHtml(content.cta.href)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(content.cta.label)} &rarr;</a>
        </td></tr></table>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(content.heading)}</title>
<link href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:#f4efe9;font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe9">
<tr><td align="center" style="padding:32px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${C.border};border-radius:14px;overflow:hidden;font-family:${FONT};color:${C.text}">
    <tr><td style="height:5px;background:${C.brand};font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td align="center" style="padding:26px 32px 22px;border-bottom:1px solid ${C.border}">
      <a href="${escapeHtml(clientUrl)}" style="text-decoration:none">
        <img src="cid:${LOGO_CID}" width="190" height="60" alt="${escapeHtml(BRAND.name)}" style="display:block;width:190px;height:auto;border:0;font-size:22px;font-weight:600;color:${C.brand}">
      </a>
    </td></tr>
    <tr><td style="padding:32px 32px 28px">
      ${content.eyebrow ? `<p style="margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:${C.accent}">${escapeHtml(content.eyebrow)}</p>` : ''}
      <h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;font-weight:600;letter-spacing:-0.3px;color:${C.text}">${escapeHtml(content.heading)}</h1>
      ${content.body}
      ${button}
    </td></tr>
    <tr><td style="background:${C.dark};padding:26px 32px;color:#b3aaa1;font-size:13px;line-height:1.7">
      <p style="margin:0 0 4px;font-size:16px;font-weight:600;color:#ffffff">Auto<span style="color:${C.brand}">Sphere</span></p>
      <p style="margin:0 0 14px;font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#8c837a">${escapeHtml(BRAND.tagline)}</p>
      <p style="margin:0 0 14px">${escapeHtml(BRAND.address)}<br>${escapeHtml(BRAND.phone)} &middot; <a href="mailto:${escapeHtml(BRAND.email)}" style="color:#f99a52;text-decoration:none">${escapeHtml(BRAND.email)}</a></p>
      <p style="margin:0 0 16px">${link('/products', 'Browse cars')} &nbsp;&middot;&nbsp; ${link('/user/order', 'My orders')} &nbsp;&middot;&nbsp; ${link('/contact', 'Contact us')}</p>
      <p style="margin:0;padding-top:14px;border-top:1px solid #352e28;font-size:12px;color:#8c837a">${escapeHtml(content.reason)}</p>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}
