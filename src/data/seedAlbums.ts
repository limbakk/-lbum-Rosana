import type { AlbumSection } from '../types/album';

export const INTRO_PORTRAIT_SRC =
  '/assets/aistudio/Screenshot_20261224-104352_Instagram_1_b0f9babe.png';

export const SEED_ALBUMS: AlbumSection[] = [
  {
    id: 'album-morning-light',
    title: 'Luz de mañana',
    subtitle: 'Ventanas abiertas antes de que la casa despertara',
    yearLabel: 'Primavera · 2024',
    createdAt: 1710000000000,
    photos: [
      {
        id: 'photo-morning-window',
        src: '/src/assets/images/memory_morning_window_1797678402705.jpg',
        alt: 'Taza de cerámica y rama de olivo junto a una ventana de madera abierta',
        caption: 'Primer té junto al postigo norte, antes de que el valle templara.',
        dateLabel: 'Abril de 2024',
        location: 'Casa antigua, Andalucía',
        addedAt: 1710000100000,
      },
      {
        id: 'photo-coastal-walk',
        src: '/src/assets/images/memory_coastal_walk_1797678402575.jpg',
        alt: 'Escalones de piedra caliza descendiendo hacia un mar plateado en calma',
        caption: 'Escalones de piedra hacia el agua, en silencio tras bajar la marea.',
        dateLabel: 'Mayo de 2024',
        location: 'Cala del norte',
        addedAt: 1710000200000,
      },
    ],
  },
  {
    id: 'album-quiet-hours',
    title: 'Horas tranquilas',
    subtitle: 'Notas manuscritas y faroles ámbar al anochecer',
    yearLabel: 'Otoño · 2024',
    createdAt: 1720000000000,
    photos: [
      {
        id: 'photo-botanical-letters',
        src: '/src/assets/images/memory_botanical_letters_1797678403217.jpg',
        alt: 'Sobres de algodón antiguo atados con cinta de seda junto a una pluma y jazmín',
        caption: 'Cartas guardadas en el cajón de cedro, atadas con seda desvaída.',
        dateLabel: 'Octubre de 2024',
        location: 'Escritorio',
        addedAt: 1720000100000,
      },
      {
        id: 'photo-evening-street',
        src: '/src/assets/images/memory_evening_street_1797678403677.jpg',
        alt: 'Callejuela empedrada al crepúsculo iluminada por un farol de hierro forjado',
        caption: 'Luz de farol por la calle baja después de la lluvia.',
        dateLabel: 'Noviembre de 2024',
        location: 'Barrio alto',
        addedAt: 1720000200000,
      },
    ],
  },
  {
    id: 'album-sundays-garden',
    title: 'Domingos y jardín',
    subtitle: 'Sombra prestada bajo los viejos olivos',
    yearLabel: 'Verano · 2025',
    createdAt: 1730000000000,
    photos: [
      {
        id: 'photo-linden-garden',
        src: '/src/assets/images/memory_linden_garden_1797678404252.jpg',
        alt: 'Banco de piedra con musgo bajo olivos, con un sombrero de paja y un libro cerrado',
        caption: 'Abierto sobre el banco hasta que llegó la brisa de la tarde.',
        dateLabel: 'Julio de 2025',
        location: 'Huerto bajo',
        addedAt: 1730000100000,
      },
    ],
  },
];

/**
 * Mapa no destructivo para traducir únicamente textos semilla originales en inglés
 * guardados previamente en IndexedDB, respetando siempre títulos personalizados y fotos importadas.
 */
export const LEGACY_ENGLISH_SEED_MAP: Record<string, string> = {
  'Morning Light': 'Luz de mañana',
  'Windows left open before the house stirred':
    'Ventanas abiertas antes de que la casa despertara',
  'Spring · 2024': 'Primavera · 2024',
  'Quiet Hours': 'Horas tranquilas',
  'Handwritten notes and amber lanterns at dusk':
    'Notas manuscritas y faroles ámbar al anochecer',
  'Autumn · 2024': 'Otoño · 2024',
  'Sundays & Garden': 'Domingos y jardín',
  'Borrowed shade beneath the old olive trees':
    'Sombra prestada bajo los viejos olivos',
  'Summer · 2025': 'Verano · 2025',
  'A quiet chapter waiting for its first photograph':
    'Un capítulo tranquilo esperando su primera fotografía',
  'Added to your private collection': 'Añadido a tu colección privada',
  'First tea by the north shutter, before the valley warmed.':
    'Primer té junto al postigo norte, antes de que el valle templara.',
  'Ceramic teacup and olive branch beside an open shuttered wooden window':
    'Taza de cerámica y rama de olivo junto a una ventana de madera abierta',
  'April 2024': 'Abril de 2024',
  'Old House, Andalusia': 'Casa antigua, Andalucía',
  'Stone steps to the water, quiet after the tide turned.':
    'Escalones de piedra hacia el agua, en silencio tras bajar la marea.',
  'Weathered limestone steps descending toward a calm silver sea at golden hour':
    'Escalones de piedra caliza descendiendo hacia un mar plateado en calma',
  'May 2024': 'Mayo de 2024',
  'Northern Cove': 'Cala del norte',
  'Letters kept in the cedar drawer, tied with faded silk.':
    'Cartas guardadas en el cajón de cedro, atadas con seda desvaída.',
  'Aged cotton envelopes tied with silk ribbon beside a brass fountain pen and jasmine sprig':
    'Sobres de algodón antiguo atados con cinta de seda junto a una pluma y jazmín',
  'October 2024': 'Octubre de 2024',
  'Writing Desk': 'Escritorio',
  'Lantern light along the lower lane after rain.':
    'Luz de farol por la calle baja después de la lluvia.',
  'Cobblestone alley at twilight lit by a single warm wrought-iron lantern':
    'Callejuela empedrada al crepúsculo iluminada por un farol de hierro forjado',
  'November 2024': 'Noviembre de 2024',
  'Upper Quarter': 'Barrio alto',
  'Left open on the bench until the evening breeze arrived.':
    'Abierto sobre el banco hasta que llegó la brisa de la tarde.',
  'Mossy stone bench beneath olive trees with a straw hat and closed linen book':
    'Banco de piedra con musgo bajo olivos, con un sombrero de paja y un libro cerrado',
  'July 2025': 'Julio de 2025',
  'Lower Orchard': 'Huerto bajo',
};
