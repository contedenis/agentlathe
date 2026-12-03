import { createServer } from "node:net";
import { GenericContainer, Wait } from "testcontainers";

export const DEX_PASSWORD = "password";
export const DEX_ADMIN = "admin@agentlathe.test";
export const DEX_EDITOR = "editor@agentlathe.test";
const CLIENT_ID = "agentlathe";
const CLIENT_SECRET = "agentlathe-e2e-secret";
const PASSWORD_HASH =
  "$2a$10$2b2cU8CPhOTaGrs1HRQuAueS7JTT5ZHsHSzYiFPm1leZck7Mc8T4W";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });

function config(issuer, appPort) {
  const users = [DEX_ADMIN, DEX_EDITOR]
    .map(
      (email, i) => `  - email: ${email}
    username: ${email.split("@")[0]}
    userID: 00000000-0000-4000-8000-00000000000${i + 1}
    hash: "${PASSWORD_HASH}"`,
    )
    .join("\n");
  return `issuer: ${issuer}
storage:
  type: memory
web:
  http: 0.0.0.0:5556
oauth2:
  skipApprovalScreen: true
staticClients:
  - id: ${CLIENT_ID}
    name: agentlathe
    secret: ${CLIENT_SECRET}
    redirectURIs:
      - http://localhost:${appPort}/api/auth/callback/oidc
enablePasswordDB: true
staticPasswords:
${users}
`;
}

export async function startDex(appPort) {
  const port = await freePort();
  const issuer = `http://localhost:${port}/dex`;
  const container = await new GenericContainer("ghcr.io/dexidp/dex:v2.46.1")
    .withCommand(["dex", "serve", "/etc/dex/dex.yaml"])
    .withCopyContentToContainer([
      { content: config(issuer, appPort), target: "/etc/dex/dex.yaml" },
    ])
    .withExposedPorts({ container: 5556, host: port })
    .withWaitStrategy(
      Wait.forHttp("/dex/.well-known/openid-configuration", 5556),
    )
    .start();
  return {
    container,
    env: {
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: CLIENT_ID,
      OIDC_CLIENT_SECRET: CLIENT_SECRET,
      OIDC_PROVIDER_NAME: "Dex",
      ADMIN_EMAIL: DEX_ADMIN,
      AUTH_SECRET: "e2e-auth-secret-e2e-auth-secret-e2e-auth-secret",
    },
  };
}

export async function signInWithDex(page, email) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Dex" }).click();
  await page.getByLabel("Email Address").fill(email);
  await page.getByLabel("Password").fill(DEX_PASSWORD);
  await page.getByRole("button", { name: "Login" }).click();
  await page.waitForURL(
    (url) =>
      !url.pathname.startsWith("/dex") && !url.pathname.startsWith("/api/auth"),
    { timeout: 120_000 },
  );
}
