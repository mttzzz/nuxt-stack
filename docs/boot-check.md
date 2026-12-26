# What the server will not start without

```ts
// nuxt.config.ts — what is neither in the image nor in the defaults
export default defineNuxtConfig({
  stack: { requiredEnv: ['POSTGRES_URL', 'BETTER_AUTH_SECRET', 'NUXT_MAILER_HOST'] },
})
```

The built server does not start without any one of these variables, and an empty one is the same as a missing one. The log and Sentry name all the missing ones together, without
values:

```text
error: [nuxt-stack] сервер не стартует, в окружении нет: BETTER_AUTH_SECRET, NUXT_MAILER_HOST
```

The process exits with an error, the pod does not become ready, the rollout stalls on it, and the previous pods keep working. Without the check, people would be the ones to find the gap:
the email with the code did not go out, a page answered 500.

- **`NODE_ENV=production` is always required,** but do not write it into the list. Better Auth uses it to turn on secure cookies and sign-in limits, and it does not get into the image
  by itself: the line `ENV NODE_ENV=production` is needed in the last stage of the Dockerfile.
- The check runs before the application code. A Nitro plugin with the same check is too late: the database module without an address throws already on import, and the log would name one
  variable instead of all of them.
- **Value format** (length of a secret, shape of an address) is up to the project, in a plugin `server/plugins/00-….ts` that throws: it gets its turn once everything is
  set.
- Only a rollout is checked: a Kubernetes pod or, outside the cluster, a server with `SENTRY_DISABLED=0`. The build, dev, the lane (`HOSTSTACK_DB_BASE`), the test stand
  (`NODE_ENV=test`, `NUXT_TEST_MODE=1`) and a built server started by hand all start without the check.
- Server-side Sentry is turned on by the same rule. In a pod it works even without `NODE_ENV=production`: otherwise a forgotten variable would silently turn off error
  reports, and the refusal to start would not reach it.
- A second deployment of the same image needs the same variables: there is one list per build.
