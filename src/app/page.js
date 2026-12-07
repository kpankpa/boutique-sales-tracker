'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet } from '../viewmodels/api';
import BrandLoader from '../views/components/BrandLoader';

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    apiGet('/status')
      .then((status) => {
        if (!status.installed) return router.replace('/staff/install');
        return router.replace('/shop');
      })
      .catch(() => router.replace('/staff/install'));
  }, [router]);

  return <BrandLoader fullScreen label="Opening Sneakwise" />;
}
