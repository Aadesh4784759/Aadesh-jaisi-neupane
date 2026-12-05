<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0"
  xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:sitemap="http://www.sitemaps.org/schemas/sitemap/0.9">
  <xsl:output method="html" version="1.0" encoding="UTF-8" indent="yes" />
  <xsl:template match="/">
    <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <title>XML Sitemap — Aadesh AI</title>
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; background: #070510; color: #f5f3ff; margin: 0; padding: 32px 20px; }
          .wrap { max-width: 780px; margin: 0 auto; }
          h1 { font-size: 20px; margin: 0 0 8px; }
          p { color: #c4b5fd; font-size: 14px; margin: 0 0 20px; }
          table { width: 100%; border-collapse: collapse; background: #110c24; border: 1px solid #2e1065; border-radius: 8px; overflow: hidden; }
          th, td { text-align: left; padding: 12px 14px; border-bottom: 1px solid #1e163d; font-size: 14px; }
          th { color: #ddd6fe; font-weight: 600; background: #171030; }
          a { color: #a78bfa; text-decoration: none; }
          a:hover { text-decoration: underline; }
        </style>
      </head>
      <body>
        <div class="wrap">
          <h1>XML Sitemap</h1>
          <p>Canonical public URLs indexed for Aadesh AI Global (<xsl:value-of select="count(sitemap:urlset/sitemap:url)" /> URL).</p>
          <table>
            <thead>
              <tr>
                <th>URL</th>
                <th>Priority</th>
                <th>Change Freq</th>
                <th>Last Modified</th>
              </tr>
            </thead>
            <tbody>
              <xsl:for-each select="sitemap:urlset/sitemap:url">
                <tr>
                  <td><a href="{sitemap:loc}"><xsl:value-of select="sitemap:loc" /></a></td>
                  <td><xsl:value-of select="sitemap:priority" /></td>
                  <td><xsl:value-of select="sitemap:changefreq" /></td>
                  <td><xsl:value-of select="sitemap:lastmod" /></td>
                </tr>
              </xsl:for-each>
            </tbody>
          </table>
        </div>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
