/* What stands for the chat tile in a project without `stack.voice`, so that nothing of `/voice` and its dependencies is asked for. */

export default function ChatNone(): never {
  throw new Error('[nuxt-stack] `chat` on the profile needs `stack.voice`')
}
