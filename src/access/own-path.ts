/* An address inside the application, for the browser and the server alike. No imports: the file goes everywhere. */

/* The browser reads `//host`, `/\\host` and the same with a whitespace character between them as a foreign address. */
export const OWN_PATH = /^\/(?![/\\\s])/u
