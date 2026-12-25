declare global {
  interface Window {
    /** Что фикстуре делать, говорит тест: ставит до загрузки документа. */
    fixtureFlags?: { silent?: boolean; noCanReload?: boolean; isSaving?: boolean; appGuard?: boolean }
    fixtureReport: (event: string) => Promise<void>
  }
}

/** Событие — тесту: он переживает перезагрузку документа, переменные страницы — нет. */
export function report(event: string): void {
  void window.fixtureReport(event)
}
