import type { Metadata } from 'next';
import SelectionFlow from './SelectionFlow';

export const metadata: Metadata = { title: 'Course selection · Teaching allocation' };

export default function Page() {
  return <SelectionFlow />;
}
