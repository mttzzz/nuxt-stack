import { startPod } from './pod.ts'

/* A pod that takes a job and holds it until the pod is killed: `bun doomed-pod.ts <database URL>`. */
startPod(process.argv[2] ?? '', () => Promise.withResolvers<void>().promise)
