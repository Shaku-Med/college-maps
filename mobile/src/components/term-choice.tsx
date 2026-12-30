import { Text, View } from 'react-native';

import { ChoiceChips } from '@/components/choice-chips';
import { findTerm, openTerms } from '@/lib/semesters';

/** Which semester a class is for. Hidden when there is nothing to choose between. */
export function TermChoice({ value, onChange }: { value: string | null; onChange: (term: string) => void }) {
  const open = openTerms(new Date());
  const own = findTerm(value);
  const choices = own && !open.includes(own) ? [own, ...open] : open;
  if (choices.length < 2) return null;
  return (
    <View className="gap-2">
      <Text className="text-sm font-medium text-foreground">Semester</Text>
      <ChoiceChips choices={choices.map((term) => ({ id: term.id, label: term.name }))} value={value ?? ''} onChange={onChange} />
    </View>
  );
}
