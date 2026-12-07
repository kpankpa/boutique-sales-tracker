import './globals.css';
import ServiceWorker from '../views/components/ServiceWorker';

export const metadata = {
  title: 'Sneakwise POS',
  description: 'Till, stock and customer tracker for Sneakwise Sneaker Boutique',
  icons: {
    icon: [
      { url: '/favicon.png', type: 'image/png', sizes: '32x32' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' }
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
    shortcut: ['/favicon.png']
  }
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#EA580C'
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <ServiceWorker />
        {children}
      </body>
    </html>
  );
}
