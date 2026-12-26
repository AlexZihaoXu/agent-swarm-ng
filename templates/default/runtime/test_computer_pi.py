"""The /usr/bin/pi launcher (pi.sh): which copy of Pi runs, and what `pi update` prepares."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

LAUNCHER = Path(__file__).with_name('pi.sh')


def install(root, version):
    binary = root / 'releases' / version / 'node_modules/.bin/pi'
    binary.parent.mkdir(parents=True)
    binary.write_text(f'#!/bin/sh\necho "{version} $PI_MANAGED_INSTALL_ROOT $*"\n')
    binary.chmod(0o755)
    (root / 'managed-install.json').write_text(json.dumps({'kind': 'pi-managed-install'}))
    (root / 'current-version').write_text(version + '\n')


@unittest.skipIf(os.getuid() == 0, 'root does not get its own copy')
class PiLauncherTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.image, self.home = Path(folder.name) / 'image', Path(folder.name) / 'home'
        self.own = self.home / '.pi/agent/install'
        self.home.mkdir()
        install(self.image, '1.9.0')
        self.launcher = Path(folder.name) / 'pi'
        self.launcher.write_text(LAUNCHER.read_text().replace('/usr/lib/agent-swarm/pi', str(self.image)))

    def pi(self, *arguments):
        env = {'PATH': os.environ['PATH'], 'HOME': str(self.home)}
        return subprocess.run(['sh', str(self.launcher), *arguments], env=env, check=True, capture_output=True, text=True).stdout.strip()

    def test_runs_the_image_copy_and_leaves_the_home_alone(self):
        self.assertEqual(self.pi('--print', 'a b'), f'1.9.0 {self.image} --print a b')
        self.assertFalse((self.home / '.pi').exists())

    def test_update_runs_from_a_copy_in_the_home(self):
        self.assertEqual(self.pi('update'), f'1.9.0 {self.own} update')
        self.assertEqual(list((self.own / 'staging').iterdir()), [])
        self.assertEqual(self.pi('--version'), f'1.9.0 {self.own} --version')

    def test_the_newer_copy_runs(self):
        install(self.own, '1.10.0')
        self.assertEqual(self.pi(), f'1.10.0 {self.own}')
        (self.own / 'current-version').write_text('1.8.0\n')
        install_old = self.own / 'releases/1.8.0/node_modules/.bin'
        install_old.mkdir(parents=True)
        (install_old / 'pi').write_text('#!/bin/sh\necho old\n')
        (install_old / 'pi').chmod(0o755)
        self.assertEqual(self.pi(), f'1.9.0 {self.image}')
        self.assertEqual(self.pi('update'), f'1.9.0 {self.own} update')

    def test_a_broken_home_copy_falls_back_to_the_image(self):
        install(self.own, '1.10.0')
        (self.own / 'current-version').write_text('')
        self.assertEqual(self.pi(), f'1.9.0 {self.image}')


if __name__ == '__main__':
    unittest.main()
