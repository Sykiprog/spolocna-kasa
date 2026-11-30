import { addIcons } from 'ionicons';
import {
  addOutline,
  arrowBackOutline,
  arrowDownOutline,
  arrowUpOutline,
  chevronDownOutline,
  chevronForwardOutline,
  documentTextOutline,
  ellipsisHorizontal,
  pencilOutline,
  peopleOutline,
  personCircle,
  personOutline,
  refreshOutline,
  scanOutline,
  timeOutline,
  walletOutline,
} from 'ionicons/icons';

addIcons({
  addOutline,
  arrowBackOutline,
  arrowDownOutline,
  arrowUpOutline,
  chevronDownOutline,
  chevronForwardOutline,
  documentTextOutline,
  ellipsisHorizontal,
  pencilOutline,
  peopleOutline,
  personCircle,
  personOutline,
  refreshOutline,
  scanOutline,
  timeOutline,
  walletOutline,
});

// Doplnenie pre prostredie jsdom používané unit testami.
if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
