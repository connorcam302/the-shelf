'use client';

import { useRouter } from 'next/navigation';
import { useClub } from './club-provider';
import { mediaTypeOf } from '@/lib/media';

export default function PeoplePage() {
  const router = useRouter();
  const { collection: games, mediaType, changeMediaType, setSelectedId, setShowForm, members } = useClub();

  return <section className="people-section"><p>These member profiles and recommendations are sample data.</p><div className="people-list">{members.map(member => <article key={member.id}><span className="friend-avatar large">{member.initials}</span><div><h3>{member.name}{member.id === 'you' ? ' (you)' : ''}</h3><p>{member.platforms.join(' · ')}</p><span>{games.filter(g => g.contributorId === member.id).length} recommendations</span></div><button className="text-button" onClick={() => { const game = games.find(g => g.contributorId === member.id && mediaTypeOf(g) === mediaType) ?? games.find(g => g.contributorId === member.id); if (game) { changeMediaType(mediaTypeOf(game)); setSelectedId(game.id); setShowForm(false); router.push('/collection'); } }} disabled={!games.some(g => g.contributorId === member.id)}>Visit shelf</button></article>)}</div></section>;
}
