// /src/app/manifest.ts
import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Claritas — Gestão Patrimonial & Suíte Quant',
    short_name: 'Claritas',
    description:
      'Plataforma integrada de gestão patrimonial, pesquisa estatística quantitativa e laboratórios Deriv.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    lang: 'pt-BR',
    background_color: '#0F172A',
    theme_color: '#1D4ED8',
    categories: ['finance', 'productivity'],
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Apex HFT Desk',
        short_name: 'Apex HFT',
        description: 'Abrir laboratório HFT de microestrutura e convexidade',
        url: '/apex-hft-lab',
        icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Backtesting Estatístico',
        short_name: 'Backtest',
        description: 'Abrir motor estatístico com Holm e Monte Carlo',
        url: '/backtesting',
        icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Painel Executivo',
        short_name: 'Painel',
        description: 'Abrir visão geral patrimonial e financeira',
        url: '/',
        icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
