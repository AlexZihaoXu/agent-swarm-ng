# Protected mode

A server can start without one of its disks: unplugged, broken, or only slow. Starting the swarm then would run agents without their computers, and write files to an empty folder where a disk should be mounted. With `REQUIRED_STORAGE` set, the swarm checks first. If something is missing it starts in **protected mode**: no agent, timer, Discord bot or computer runs, and the dashboard says what is missing.

## What is required

`REQUIRED_STORAGE` in `.env` lists what this machine must have, separated by `;`. A name after `=` is what the dashboard calls it. Empty (the default) turns the check off.

| Entry | There when |
| --- | --- |
| `disk:<name>` | a disk or partition with this partition label, partition UUID (Linux 6.9 or newer), device name (`sda1`) or WWID is connected |
| `pool:<name>` | this ZFS pool is imported and `ONLINE` or `DEGRADED` |
| `folder:</path>` | this folder is on the host and not empty (an unmounted disk leaves an empty one) |

A mirror works with one of its disks, so name both with `disk:` if one missing should count. An entry that cannot be read counts as missing, so a typing mistake is seen. For example, two SSDs, one holding half of `tank` and one the other half and `bulk`:

```sh
REQUIRED_STORAGE=disk:diskA-tank=First SSD; disk:diskB-tank=Second SSD; pool:tank; pool:bulk
```

`lsblk -o NAME,PARTLABEL,PARTUUID` shows the names.

## How it works

- The **controller** (`computer-controller/src/startup.ts`) checks when it starts, before it starts any computer, and gives a slow disk 20 seconds to appear. It reads the host's `/sys` and `/proc`, and looks at folders through a read-only helper container.
- The **backend** (`backend/src/index.ts`) asks the controller before it loads anything of the swarm. In protected mode it loads only `protected/app.ts`: sign-in, `GET /api/startup` and `POST /api/startup/leave`. Everything else answers 503 with `x-swarm-protected`, so a page that was open switches over too. A controller that does not answer for a minute also means protected mode. People with notifications on for "started" are told, and the audit log has it as a failed `system.start`.
- **Check again** (admin) looks once more, and starts normally when all is there. **Start anyway** (admin) starts without what is missing, until the host starts again. Either way the backend's process ends and its restart policy brings it back normally.

It decides at start only: a disk that goes while the swarm runs does not stop it. After restarting only the controller with something missing, restart the backend too: it is the one that shows protected mode, and that remembers "Start anyway".

## The host has to start too

The dashboard can only say what is missing if the host and Docker start without it. In `/etc/fstab`, give every mount that depends on such a disk `nofail`, or a missing one stops the boot in emergency mode. Make its empty mount point immutable while nothing is mounted on it (`chattr +i`): Docker otherwise creates missing bind folders there, on the system disk.
