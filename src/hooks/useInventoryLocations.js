import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { applyPlaceEvent, guestAtlasKey } from '../services/atlas.mjs';
import { inventoryLocations } from '../services/inventoryLocations.mjs';

// Inventory is keyed by user, company and role. Keep the cursor local to that
// screen and discard it when switching workspaces or leaving Inventory.
export default function useInventoryLocations(company, guest) {
  const [directory, setDirectory] = useState(null);
  const [failed, setFailed] = useState(false);
  const cursor = useRef({ since: 0, places: Object.create(null) });
  const pending = useRef(null);
  const key = guestAtlasKey(company);
  const refresh = useCallback(() => {
    if (!company) return Promise.resolve(null);
    if (pending.current) return pending.current;
    async function load() {
      let events;
      const places = Object.create(null);
      if (guest) {
        events = JSON.parse(localStorage.getItem(key) || '[]');
      } else {
        const { since } = cursor.current;
        const { data, error } = await supabase.rpc('atlas_sync', { company, since, command: null });
        if (error) throw error;
        events = data;
        Object.assign(places, cursor.current.places);
      }
      for (const event of events) applyPlaceEvent(places, event);
      const next = inventoryLocations(places);
      cursor.current = { since: events.at(-1)?.seq ?? cursor.current.since, places };
      setDirectory(next);
      setFailed(false);
      return next;
    }
    pending.current = load().catch(() => {
      setDirectory(null);
      setFailed(true);
      return null;
    }).finally(() => { pending.current = null; });
    return pending.current;
  }, [company, guest, key]);

  useEffect(() => {
    refresh();
    const changed = event => { if (!event.key || event.key === key) refresh(); };
    window.addEventListener('focus', refresh);
    if (guest) window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', changed);
    };
  }, [refresh, guest, key]);
  return { directory, failed, refresh };
}
