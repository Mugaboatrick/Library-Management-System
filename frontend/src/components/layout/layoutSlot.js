import { createContext, useContext } from 'react';

// Pages have always rendered their own <AdminLayout> / <UserLayout> /
// <PublicLayout> wrapper. Route-level shells now render the real layout once,
// so a page's wrapper must become transparent. A page checks this context
// before mounting the layout frame, which keeps every layout hook (socket
// listeners, notification polling, scroll state) from running twice.
export const LayoutSlotContext = createContext(null);

export const useInsideLayoutSlot = () => useContext(LayoutSlotContext) !== null;
