/// <reference types="vite/client" />
import type { LodgeApi } from '../../shared/types';

declare global {
  interface Window {
    lodge: LodgeApi;
  }
}

export {};
