export interface SeedChain {
  id: string;
  name: string;
  externalId: string;
  color: string;
  logoUrl: string | null;
  sortOrder: number;
}

export interface SeedCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export const INITIAL_CHAINS: readonly SeedChain[] = [
  {
    id: "rema-1000",
    name: "REMA 1000",
    externalId: "rema-1000",
    color: "#014693",
    logoUrl: null,
    sortOrder: 1,
  },
  {
    id: "netto",
    name: "Netto",
    externalId: "netto",
    color: "#E5B800",
    logoUrl: null,
    sortOrder: 2,
  },
  {
    id: "lidl",
    name: "Lidl",
    externalId: "lidl",
    color: "#0347A1",
    logoUrl: null,
    sortOrder: 3,
  },
  {
    id: "meny",
    name: "MENY",
    externalId: "meny",
    color: "#CD0931",
    logoUrl: null,
    sortOrder: 4,
  },
  {
    id: "365discount",
    name: "365discount",
    externalId: "365discount",
    color: "#01AA46",
    logoUrl: null,
    sortOrder: 5,
  },
];

export const INITIAL_CATEGORIES: readonly SeedCategory[] = [
  { id: "frugt-og-groent", name: "Frugt & grønt", sortOrder: 1 },
  { id: "broed-og-bagvaerk", name: "Brød & bagværk", sortOrder: 2 },
  { id: "koed-og-fjerkrae", name: "Kød & fjerkræ", sortOrder: 3 },
  { id: "fisk-og-skaldyr", name: "Fisk & skaldyr", sortOrder: 4 },
  { id: "paalaeg-og-koel", name: "Pålæg & køl", sortOrder: 5 },
  { id: "maelk-og-mejeri", name: "Mælk & mejeri", sortOrder: 6 },
  {
    id: "smoer-og-blandingsprodukter",
    name: "Smør & blandingsprodukter",
    sortOrder: 7,
  },
  { id: "ost", name: "Ost", sortOrder: 8 },
  { id: "skrabeaeg-og-aeg", name: "Skrabeæg & æg", sortOrder: 9 },
  { id: "frost", name: "Frost", sortOrder: 10 },
  { id: "kaffe-og-te", name: "Kaffe & te", sortOrder: 11 },
  { id: "morgenmad", name: "Morgenmad", sortOrder: 12 },
  { id: "pasta-ris-og-korn", name: "Pasta, ris & korn", sortOrder: 13 },
  { id: "kolonial-og-konserves", name: "Kolonial & konserves", sortOrder: 14 },
  { id: "drikkevarer", name: "Drikkevarer", sortOrder: 15 },
  { id: "oel-vin-og-spiritus", name: "Øl, vin & spiritus", sortOrder: 16 },
  { id: "slik-og-snacks", name: "Slik & snacks", sortOrder: 17 },
  { id: "husholdning", name: "Husholdning", sortOrder: 18 },
  { id: "personlig-pleje", name: "Personlig pleje", sortOrder: 19 },
  { id: "baby-og-smaaboern", name: "Baby & småbørn", sortOrder: 20 },
  { id: "nonfood-og-diverse", name: "Nonfood & diverse", sortOrder: 21 },
];
