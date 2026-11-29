'use client';

import Link from 'next/link';
import { Paintbrush } from 'lucide-react';
import { useClub } from './club-provider';
import RoomEditor from './room-editor';
import ShelfPage from './shelf-page';
import { roomDesignOrDefault } from '@/lib/room-design';

/** A member's room: their own shelves, and for your own room, the floor plan to customise it. */
export default function RoomPage() {
  const { members, meId, roomOwnerId, ownRoom, rooms, editingDesign, setEditingDesign, saveRoom, busy, setMessage, view } = useClub();
  const owner = members.find(member => member.id === roomOwnerId);
  if (!owner) return <section className="room-missing"><h2>This room isn’t here</h2><p>That member isn’t in this club. <Link href="/people">See everyone’s rooms</Link>.</p></section>;

  if (ownRoom && editingDesign) {
    const saved = roomDesignOrDefault(rooms[meId]);
    return <div className={`room-editor-layout ${view === '3d' ? 'over-scene' : ''}`}>
      <RoomEditor value={editingDesign} onChange={setEditingDesign} saving={busy} dirty={JSON.stringify(editingDesign) !== JSON.stringify(saved)}
        onDiscard={() => { setEditingDesign(null); requestAnimationFrame(() => document.getElementById('customise-room-button')?.focus({ preventScroll: true })); }}
        onSave={async () => {
          if (await saveRoom(editingDesign)) { setEditingDesign(null); setMessage('Your room is saved. Friends see it when they visit.'); }
        }} />
    </div>;
  }

  return <>
    <div className="room-bar">
      <p>{ownRoom ? 'Your own shelves. Some of each are picked at random for the communal shelf when you join a draw.' : `${owner.name}’s own shelves and room.`}</p>
      {ownRoom && <button id="customise-room-button" className="button secondary" onClick={() => setEditingDesign(roomDesignOrDefault(rooms[meId]))}><Paintbrush size={16} aria-hidden="true" />Customise your room</button>}
    </div>
    <ShelfPage />
  </>;
}
