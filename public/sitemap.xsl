<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0"
  xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:sitemap="http://www.sitemaps.org/schemas/sitemap/0.9">
  <xsl:output method="html" version="1.0" encoding="UTF-8" indent="yes" />
  <xsl:template match="/">
    <html lang="en" class="dark">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>XML Sitemap — Aadesh AI Global</title>
        <script src="https://cdn.tailwindcss.com"></script>
      </head>
      <body class="min-h-screen bg-[#070510] text-violet-50 antialiased px-4 py-10">
        <main class="mx-auto max-w-4xl">
          <header class="mb-6">
            <h1 class="text-2xl font-bold tracking-tight text-white">XML Sitemap — Aadesh AI Global</h1>
            <p class="mt-1 text-sm text-violet-300">
              Canonical public URLs indexed (<xsl:value-of select="count(sitemap:urlset/sitemap:url)" /> URL).
            </p>
          </header>
          <div class="overflow-x-auto rounded-xl border border-violet-900/60 bg-[#110c24] shadow-xl">
            <table class="w-full border-collapse text-left text-sm">
              <thead class="bg-[#171030] text-xs uppercase tracking-wider text-violet-200">
                <tr>
                  <th class="px-5 py-3.5 font-semibold">URL</th>
                  <th class="px-5 py-3.5 font-semibold">Last Modified</th>
                  <th class="px-5 py-3.5 font-semibold">Change Frequency</th>
                  <th class="px-5 py-3.5 font-semibold">Priority</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-violet-950/80">
                <xsl:for-each select="sitemap:urlset/sitemap:url">
                  <tr class="transition-colors hover:bg-violet-950/40">
                    <td class="px-5 py-3.5 font-medium">
                      <a href="{sitemap:loc}" class="text-violet-400 hover:text-violet-300 hover:underline">
                        <xsl:value-of select="sitemap:loc" />
                      </a>
                    </td>
                    <td class="px-5 py-3.5 text-violet-200">
                      <xsl:value-of select="sitemap:lastmod" />
                    </td>
                    <td class="px-5 py-3.5 text-violet-200">
                      <xsl:value-of select="sitemap:changefreq" />
                    </td>
                    <td class="px-5 py-3.5 font-mono text-violet-300">
                      <xsl:value-of select="sitemap:priority" />
                    </td>
                  </tr>
                </xsl:for-each>
              </tbody>
            </table>
          </div>
        </main>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
