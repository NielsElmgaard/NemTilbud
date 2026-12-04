import type {
  StandardUnit,
  WatchConditionType,
  WatchTargetType,
} from "../../shared/types.js";

export interface WatchMatchedEvent {
  watchMatchId: number;
  watchId: number;
  watchName: string;
  watchTargetType: WatchTargetType;
  watchConditionType: WatchConditionType;
  offerId: string;
  chainId: string;
  productId: string | null;
  categoryId: string | null;
  totalPrice: number;
  unitPriceMin: number | null;
  standardUnit: StandardUnit | null;
  matchedAt: string;
}

export type WatchMatchedListener = (event: WatchMatchedEvent) => void;

export class WatchEventBus {
  private readonly listeners = new Set<WatchMatchedListener>();

  subscribe(listener: WatchMatchedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitWatchMatched(event: WatchMatchedEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
