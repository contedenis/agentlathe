import { apiRequest } from "@/lib/mutate";

export async function signIn(provider: string, callbackURL: string) {
  let url: string;
  try {
    ({ url } = await apiRequest<{ url: string }>("/api/auth/sign-in/social", {
      method: "POST",
      body: JSON.stringify({
        provider,
        callbackURL,
        errorCallbackURL: "/login",
      }),
    }));
  } catch (err) {
    throw new Error(
      `Sign-in could not start: the server could not reach the identity provider. Ask an admin to check OIDC_ISSUER and the server logs. (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  window.location.href = url;
}

export async function signOut() {
  await apiRequest("/api/auth/sign-out", {
    method: "POST",
    body: "{}",
  });
  window.location.href = "/login";
}

export function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";
  const unsafe = [...next].some((char) => {
    const code = char.charCodeAt(0);
    return char === "\\" || code < 0x20 || code === 0x7f;
  });
  return unsafe ? "/" : next;
}
