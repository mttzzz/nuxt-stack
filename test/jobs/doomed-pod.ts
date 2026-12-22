import { startPod } from './pod.ts'

/* Под, который берёт задачу и держит её, пока его не убьют: `bun doomed-pod.ts <адрес базы>`. */
startPod(process.argv[2] ?? '', () => Promise.withResolvers<void>().promise)
