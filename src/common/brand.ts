import { readFileSync } from 'fs';
import { resolve } from 'path';

/** Who we are, on invoices and in emails (the same details as the storefront footer). */
export const BRAND = {
  name: 'AutoSphere',
  tagline: 'Drive better. Live safer.',
  address: '12/B, Dhanmondi, Dhaka 1209, Bangladesh',
  phone: '01762915294',
  email: 'arfan.exprovia@gmail.com',
  colors: {
    brand: '#f57c1f',
    accent: '#ad4d09',
    text: '#211c18',
    muted: '#756e67',
    border: '#e9e3dc',
    cream: '#faf9f6',
    dark: '#1d1916',
  },
} as const;

/** Content id of the logo embedded in emails: `<img src="cid:autosphere-logo">`. */
export const LOGO_CID = 'autosphere-logo';

let logo: Buffer | null | undefined;

/**
 * The logo PNG (720 x 228). `assets/` sits next to `src/` and `dist/`, so the same relative
 * path works in development, tests and the Docker image. Null if the file is missing.
 */
export function brandLogo(): Buffer | null {
  if (logo === undefined) {
    try {
      logo = readFileSync(resolve(__dirname, '../../assets/brand/autosphere-logo.png'));
    } catch {
      logo = null;
    }
  }
  return logo;
}
