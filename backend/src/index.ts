import { HttpComputerController } from './computer-controller-client';
import { PlatformStore } from './platform-store';
import { startupStatus } from './protected/startup';

process.umask(0o077);
// Something this machine must have is missing (REQUIRED_STORAGE)? Then nothing of the swarm is loaded, only the page
// that says so (docs/protected-mode.md).
const url = process.env.COMPUTER_CONTROLLER_URL;
const controller = url ? new HttpComputerController(url) : null;
const status = await startupStatus(controller, new PlatformStore().dataDirectory);
if (status.protected && controller) await (await import('./protected/main')).runProtected(controller, status);
else await import('./main');
