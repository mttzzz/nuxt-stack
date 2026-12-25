import { defineHandler } from 'nitro/h3'

export default defineHandler((event) => {
  event.res.headers.set('content-type', 'application/xml')
  const urls = ['/about', '/terms'].map((path) => `<url><loc>https://my-app.example.com${path}</loc></url>`)
  return `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`
})
