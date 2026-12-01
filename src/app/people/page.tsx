import { redirect } from 'next/navigation';

/** The members panel used to be called Our people. Old links land on Members. */
export default function Page() {
  redirect('/members');
}
