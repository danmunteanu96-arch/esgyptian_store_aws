export interface ProductItem {
  id: string; // Partition key; also the sort key of both indexes.
  catalog: 'PRODUCT';
  name: string;
  priceInCents: number;
  currency: string;
  category?: string;
}
