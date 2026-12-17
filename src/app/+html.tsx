import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <ScrollViewStyleReset />
        <link rel="preload" as="fetch" href="/shivti-catalog.json" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://darchei-torah.onrender.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://proxier.torahanytime.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://lakewoodafyomi.appspot.com" crossOrigin="anonymous" />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{window.__SHIVTI_CATALOG_PROMISE__=fetch('/shivti-catalog.json').then(function(r){return r.ok?r.json():null}).catch(function(){return null});}catch(e){}",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
