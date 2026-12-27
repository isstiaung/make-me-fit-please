// Cloudflare Access in front of the two web pages. Access asks for the sign-in
// at Cloudflare's edge and passes the request on with a signed token; this checks the token,
// so a request that did not come through Access (the workers.dev address, say) is not let in.
// As Cloudflare documents it: the token is in the Cf-Access-Jwt-Assertion header, signed with
// the team's keys, issued by the team's address, for the application's audience tag.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type AccessApp = {
  /** The team's address, such as https://name.cloudflareaccess.com. */
  issuer: string;
  /** The audience tag of the one Access application that covers this page. */
  aud: string;
};

const remote = new Map<string, JWTVerifyGetKey>();
/** Where the signing keys come from. Kept by issuer so they are fetched once, not on every request. Tests replace `for`. */
export const accessKeys = {
  for(issuer: string): JWTVerifyGetKey {
    if (!remote.has(issuer)) remote.set(issuer, createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)));
    return remote.get(issuer)!;
  },
};

/**
 * Who signed in through Access for this application: their email, or "" when the token is
 * valid but carries none (a service token). Null when there is no token, or it is not a
 * valid one for this application: wrong signature, issuer or audience, or expired.
 */
export async function signedIn(token: string | null | undefined, app: AccessApp): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, accessKeys.for(app.issuer), { issuer: app.issuer, audience: app.aud, algorithms: ["RS256"] });
    return typeof payload.email === "string" ? payload.email : "";
  } catch {
    return null;
  }
}
