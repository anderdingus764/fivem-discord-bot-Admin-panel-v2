import archivo400 from '@expo-google-fonts/archivo/400Regular/Archivo_400Regular.ttf';
import archivo600 from '@expo-google-fonts/archivo/600SemiBold/Archivo_600SemiBold.ttf';
import archivo800 from '@expo-google-fonts/archivo/800ExtraBold/Archivo_800ExtraBold.ttf';
import atkinson400 from '@expo-google-fonts/atkinson-hyperlegible/400Regular/AtkinsonHyperlegible_400Regular.ttf';
import atkinson700 from '@expo-google-fonts/atkinson-hyperlegible/700Bold/AtkinsonHyperlegible_700Bold.ttf';
import barlow400 from '@expo-google-fonts/barlow/400Regular/Barlow_400Regular.ttf';
import barlow600 from '@expo-google-fonts/barlow/600SemiBold/Barlow_600SemiBold.ttf';
import barlowCondensed500 from '@expo-google-fonts/barlow-condensed/500Medium/BarlowCondensed_500Medium.ttf';
import barlowCondensed700 from '@expo-google-fonts/barlow-condensed/700Bold/BarlowCondensed_700Bold.ttf';
import chivo400 from '@expo-google-fonts/chivo/400Regular/Chivo_400Regular.ttf';
import chivo600 from '@expo-google-fonts/chivo/600SemiBold/Chivo_600SemiBold.ttf';
import chivo800 from '@expo-google-fonts/chivo/800ExtraBold/Chivo_800ExtraBold.ttf';
import plexMono500 from '@expo-google-fonts/ibm-plex-mono/500Medium/IBMPlexMono_500Medium.ttf';
import plexSans400 from '@expo-google-fonts/ibm-plex-sans/400Regular/IBMPlexSans_400Regular.ttf';
import plexSans600 from '@expo-google-fonts/ibm-plex-sans/600SemiBold/IBMPlexSans_600SemiBold.ttf';
import baskerville400 from '@expo-google-fonts/libre-baskerville/400Regular/LibreBaskerville_400Regular.ttf';
import baskervilleItalic from '@expo-google-fonts/libre-baskerville/400Regular_Italic/LibreBaskerville_400Regular_Italic.ttf';
import baskerville700 from '@expo-google-fonts/libre-baskerville/700Bold/LibreBaskerville_700Bold.ttf';
import newsreader400 from '@expo-google-fonts/newsreader/400Regular/Newsreader_400Regular.ttf';
import newsreaderItalic from '@expo-google-fonts/newsreader/400Regular_Italic/Newsreader_400Regular_Italic.ttf';
import newsreader700 from '@expo-google-fonts/newsreader/700Bold/Newsreader_700Bold.ttf';
import noto500 from '@expo-google-fonts/noto-sans/500Medium/NotoSans_500Medium.ttf';
import overpass400 from '@expo-google-fonts/overpass/400Regular/Overpass_400Regular.ttf';
import overpass700 from '@expo-google-fonts/overpass/700Bold/Overpass_700Bold.ttf';
import publicSans400 from '@expo-google-fonts/public-sans/400Regular/PublicSans_400Regular.ttf';
import publicSans600 from '@expo-google-fonts/public-sans/600SemiBold/PublicSans_600SemiBold.ttf';
import publicSans800 from '@expo-google-fonts/public-sans/800ExtraBold/PublicSans_800ExtraBold.ttf';
import zilla400 from '@expo-google-fonts/zilla-slab/400Regular/ZillaSlab_400Regular.ttf';
import zilla700 from '@expo-google-fonts/zilla-slab/700Bold/ZillaSlab_700Bold.ttf';

export const FONT_FILES = {
  archivo400,
  archivo600,
  archivo800,
  atkinson400,
  atkinson700,
  barlow400,
  barlow600,
  barlowCondensed500,
  barlowCondensed700,
  chivo400,
  chivo600,
  chivo800,
  plexMono500,
  plexSans400,
  plexSans600,
  baskerville400,
  baskervilleItalic,
  baskerville700,
  newsreader400,
  newsreaderItalic,
  newsreader700,
  noto500,
  overpass400,
  overpass700,
  publicSans400,
  publicSans600,
  publicSans800,
  zilla400,
  zilla700,
};

export type FontFile = keyof typeof FONT_FILES;