import { defineHandler } from 'nitro/h3'

export default defineHandler((event) => {
  event.res.headers.set('content-type', 'application/xml')
  const url = '<url><loc>https://my-app.example.com/about</loc></url>'
  return `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${url}</urlset>`
})
