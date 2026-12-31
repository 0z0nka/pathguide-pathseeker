declare module 'virtual:legal-docs' {
  export interface LegalDoc {
    id: string;
    title: string;
    file: string;
    text: string;
  }

  export const LEGAL_DOCS: LegalDoc[];
}
