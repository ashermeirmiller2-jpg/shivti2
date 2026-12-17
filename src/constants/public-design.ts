import { Platform } from 'react-native';

// Shared presentation tokens; listening, catalog, and navigation behavior stay separate.
export const publicDesign = {
  colors: {
    canvas: '#f7f8fa',
    surface: '#ffffff',
    ink: '#172c44',
    muted: '#637286',
    subtle: '#e9eef3',
    border: '#dce4eb',
    accent: '#087f83',
    accentInk: '#086368',
    tint: '#edf5f4',
    navy: '#102b45',
    navyRaised: '#1b3c56',
    onNavy: '#c0d3df',
    mint: '#d9f0e7',
    gold: '#b99354',
  },
  editorialFont: Platform.OS === 'web' ? 'Georgia, "Times New Roman", serif' : undefined,
};
