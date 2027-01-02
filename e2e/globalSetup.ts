import { resolveEnvFile, stackConfig } from "./fixtures";
import {
  STAND_IN_API_KEY,
  STAND_IN_IMAGE_MODEL,
  STAND_IN_URL_ENV,
} from "./standIn";
import {
  detectComposeProject,
  readEnvFile,
  recreateFunctionsContainer,
  waitForFunctionsReady,
} from "../src/api-calls/testing/liveFunctions";
import { startStandInRouter } from "../src/api-calls/testing/standInRouter";

/**
 * Starts the run's one shared stand-in model server and points the
 * stack's functions container at it, once, before any test
 * (ticket #1380). The functions read their model endpoint, key and
 * allow-lists at start, so this is the only recreation of the
 * container in the whole run: no spec recreates or restarts anything.
 * The specs that script the model take the router's lease (see
 * `e2e/standIn.ts`); every other request is answered with the
 * fake's default behaviour.
 *
 * Nothing here may skip: it throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const ROUTER_PORT = Number(process.env.E2E_STAND_IN_PORT ?? 4043);

export default async function globalSetup(): Promise<() => Promise<void>> {
  const config = stackConfig();
  const functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
  const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
  const vars = readEnvFile(envFile);
  if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
    throw new Error(
      "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the stand-in model is the only one the run talks to"
    );
  }

  const target = detectComposeProject(envFile);
  const router = await startStandInRouter(ROUTER_PORT);
  process.env[STAND_IN_URL_ENV] = router.localUrl;
  try {
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: router.containerUrl,
      GM_ASSISTANT_API_KEY: STAND_IN_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
      // The operator config marks the stand-in's third model as the
      // one that takes images (#382).
      GM_ASSISTANT_IMAGE_MODELS: STAND_IN_IMAGE_MODEL,
    });
    await waitForFunctionsReady(functionsBase);
  } catch (error) {
    await router.close().catch(() => undefined);
    throw error;
  }

  return async () => {
    try {
      // CI throws the stack copy away; a local run puts it back as it was.
      if (!process.env.CI) {
        recreateFunctionsContainer(target, {});
        await waitForFunctionsReady(functionsBase).catch(() => undefined);
      }
    } finally {
      await router.close().catch(() => undefined);
    }
  };
}
