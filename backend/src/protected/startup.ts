import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ControllerError, type StartupStatus } from '../computer-controller-client';

type Controller = {
  startup(): Promise<StartupStatus>;
  releaseStartup(force: boolean): Promise<StartupStatus>;
};
const NORMAL: StartupStatus = { protected: false, bootId: '', problems: [] };
const file = (dataDirectory: string) => join(dataDirectory, 'started-anyway.json');

/** A person chose to start without what is missing: that holds until the host starts again. */
export async function rememberStartAnyway(dataDirectory: string, bootId: string) {
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  await writeFile(file(dataDirectory), JSON.stringify({ bootId }), { mode: 0o600 });
}
async function startedAnyway(dataDirectory: string, bootId: string) {
  try {
    return bootId !== '' && JSON.parse(await readFile(file(dataDirectory), 'utf8')).bootId === bootId;
  } catch {
    return false;
  }
}

/**
 * Whether to start normally (docs/protected-mode.md). The controller looks at the host's disks; without
 * REQUIRED_STORAGE nothing is asked. A controller that does not answer cannot say that all is there.
 */
export async function startupStatus(
  controller: Controller | null,
  dataDirectory: string,
  { required = process.env.REQUIRED_STORAGE, waitMs = 60_000, stepMs = 2_000 } = {},
): Promise<StartupStatus> {
  if (!required?.trim() || !controller) return NORMAL;
  for (const until = Date.now() + waitMs; ;) {
    try {
      const status = await controller.startup();
      if (status.protected && (await startedAnyway(dataDirectory, status.bootId)))
        return await controller.releaseStartup(true);
      return status;
    } catch (error) {
      // An older controller has no such check.
      if (error instanceof ControllerError && error.status === 404) return NORMAL;
      if (Date.now() >= until)
        return {
          protected: true,
          bootId: '',
          problems: [
            {
              label: 'Computer controller',
              detail: 'It does not answer, so it is not known whether everything this machine needs is there.',
            },
          ],
        };
      await new Promise(resolve => setTimeout(resolve, stepMs));
    }
  }
}
