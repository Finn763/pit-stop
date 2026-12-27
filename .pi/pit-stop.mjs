import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../skills/pit-stop', import.meta.url));

export default function register(pi) {
  pi.on('resources_discover', () => ({ skillPaths: [skill] }));
}
