declare global {
  interface Window {
    /** The test says what the fixture must do: it sets this before the document loads. */
    fixtureFlags?: { silent?: boolean; noCanReload?: boolean; isSaving?: boolean; appGuard?: boolean }
    fixtureReport: (event: string) => Promise<void>
  }
}

/** An event for the test: the test survives a document reload, page variables don't. */
export function report(event: string): void {
  void window.fixtureReport(event)
}
