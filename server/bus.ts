type Broadcaster = (event: string, payload: unknown, room?: string) => void;

let broadcaster: Broadcaster = () => {};

export function setBroadcaster(fn: Broadcaster): void {
  broadcaster = fn;
}

export function broadcast(event: string, payload: unknown, room?: string): void {
  broadcaster(event, payload, room);
}

export const battleRoom = (id: number): string => `battle:${id}`;
export const chatRoom = (roomType: string, roomId: number): string => `chat:${roomType}:${roomId}`;
export const userRoom = (id: number): string => `user:${id}`;
