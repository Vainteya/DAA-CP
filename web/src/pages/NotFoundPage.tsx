import { EmptyState } from '../components/EmptyState';

export function NotFoundPage() {
  return (
    <EmptyState
      title="That page does not exist"
      body="Check the address, or start from the home page."
      actionLabel="Go to the home page"
      actionTo="/"
    />
  );
}
