import { View } from 'react-native';
import Add01Icon from '@hugeicons/core-free-icons/Add01Icon';
import Location01Icon from '@hugeicons/core-free-icons/Location01Icon';
import {
  PredictionChoice,
  type PredictionParticipant,
} from '@/components/predictions/PredictionCards';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';
import { StepOptionSelect } from '@/components/steps/option-select';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import type { PickemQuestion } from '@/features/predictions/api';
import { answerInput, type PickemDraft } from '@/features/predictions/pickem';
import { useTranslation } from '@/i18n';

interface EditorProps {
  draft: PickemDraft;
  setDraft: (draft: PickemDraft) => void;
  question: PickemQuestion;
  choices: string[];
  participant: (id: string) => PredictionParticipant;
  numericLabel: string;
  isTeam: boolean;
  disabled: boolean;
}

export function PickemAnswerEditor({
  draft,
  setDraft,
  question,
  choices,
  participant,
  numericLabel,
  isTeam,
  disabled,
}: EditorProps) {
  const { t } = useTranslation();
  const selected = typeof draft === 'string' ? draft : '';
  const selectedIds = Array.isArray(draft) ? draft : [];

  if (question.kind === 'yes_no') {
    return (
      <View className="flex-row gap-2">
        {[true, false].map((yes) => (
          <View key={String(yes)} className="min-w-0 flex-1">
            <PredictionChoice
              role="radio"
              label={t(yes ? 'pickemV2.yes' : 'pickemV2.no')}
              selected={draft === yes}
              disabled={disabled}
              onPress={() => setDraft(yes)}
            />
          </View>
        ))}
      </View>
    );
  }

  if (question.kind === 'total') {
    const invalid = selected !== '' && !answerInput(question, draft, choices);
    const help = t(
      invalid ? 'pickemV2.integerInvalid' : 'pickemV2.integerHelp',
    );
    return (
      <View className="gap-1.5">
        <Text className="text-sm font-semibold">{numericLabel}</Text>
        <Input
          accessibilityLabel={numericLabel}
          accessibilityHint={help}
          className="rounded-lg"
          inputMode="numeric"
          value={selected}
          invalid={invalid}
          editable={!disabled}
          onChangeText={setDraft}
        />
        <Text
          className={
            invalid
              ? 'text-xs text-destructive'
              : 'text-xs text-muted-foreground'
          }
          accessibilityLiveRegion={invalid ? 'polite' : 'none'}
        >
          {help}
        </Text>
      </View>
    );
  }

  if (question.kind === 'most_picked') {
    return (
      <View className="gap-1.5">
        {question.options?.map((option) => (
          <PredictionChoice
            key={option.key}
            role="radio"
            label={option.label}
            icon={Location01Icon}
            selected={selected === option.key}
            disabled={disabled}
            onPress={() => setDraft(option.key)}
          />
        ))}
      </View>
    );
  }

  if (!choices.length) {
    return <Text variant="muted">{t('predictions.waitForParticipants')}</Text>;
  }

  if (question.kind === 'ranking') {
    return (
      <RankedAnswerEditor
        question={question}
        choices={choices}
        selected={selectedIds}
        onSelect={setDraft}
        participant={participant}
        isTeam={isTeam}
        disabled={disabled}
      />
    );
  }

  const multiple = question.kind === 'step_qualifiers';
  const full = multiple && selectedIds.length >= question.expected;
  const name = (id: string) => participant(id).name;

  function pick(id: string) {
    if (!multiple) setDraft(id);
    else if (selectedIds.includes(id)) {
      setDraft(selectedIds.filter((choice) => choice !== id));
    } else if (!full) {
      setDraft([...selectedIds, id]);
    }
  }

  return (
    <View className="gap-1.5">
      {multiple ? (
        <Text variant="muted" className="mb-1 text-xs">
          {t('predictions.chooseUpTo', { count: question.expected })}
        </Text>
      ) : null}
      {choices.length > 8 ? (
        <>
          {multiple
            ? selectedIds.map((id) => (
                <PredictionChoice
                  key={id}
                  label={t('predictions.removeChoice', { name: name(id) })}
                  participant={participant(id)}
                  selected
                  role="checkbox"
                  disabled={disabled}
                  onPress={() => pick(id)}
                />
              ))
            : null}
          <StepOptionSelect
            label={t('predictions.participantChoice')}
            value={multiple ? '' : selected}
            options={
              multiple
                ? choices.filter((id) => !selectedIds.includes(id))
                : choices
            }
            labelFor={(id) =>
              id ? name(id) : t('predictions.selectParticipant')
            }
            renderAdornment={(id) =>
              id ? (
                <ParticipantEmblem
                  participant={participant(id)}
                  size="choice"
                />
              ) : null
            }
            disabled={disabled || full}
            onSelect={pick}
            hideLabel
          />
        </>
      ) : (
        choices.map((id) => {
          const checked = multiple ? selectedIds.includes(id) : selected === id;
          return (
            <PredictionChoice
              key={id}
              role={multiple ? 'checkbox' : 'radio'}
              label={name(id)}
              participant={participant(id)}
              selected={checked}
              disabled={disabled || (full && !checked)}
              onPress={() => pick(id)}
            />
          );
        })
      )}
    </View>
  );
}

function RankedAnswerEditor({
  choices,
  selected,
  question,
  onSelect,
  participant,
  isTeam,
  disabled,
}: Pick<
  EditorProps,
  'choices' | 'question' | 'participant' | 'isTeam' | 'disabled'
> & {
  selected: string[];
  onSelect: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const ranks = Array.from({ length: question.expected }, (_, i) =>
    choices.includes(selected[i]) ? selected[i] : '',
  );
  const filled = ranks.filter(Boolean).length;
  const placeholder = t(
    isTeam ? 'pickemV2.selectTeam' : 'pickemV2.selectPlayer',
  );

  return (
    <View className="gap-1.5">
      <Text variant="muted" className="mb-1 text-xs">
        {t(isTeam ? 'pickemV2.orderHelpTeam' : 'pickemV2.orderHelpSolo')}
      </Text>
      {ranks.map((value, index) => {
        const rank = index + 1;
        const options = choices.filter(
          (id) => id === value || !ranks.includes(id),
        );
        if (value) options.unshift('');
        return (
          <View key={rank} className="flex-row items-center gap-2">
            <Text
              accessible={false}
              importantForAccessibility="no"
              className="w-5 text-center text-sm font-bold text-primary-text"
            >
              {rank}
            </Text>
            <View className="min-w-0 flex-1">
              <StepOptionSelect
                label={t('pickemV2.rank', { rank })}
                value={value}
                options={options}
                labelFor={(id) => (id ? participant(id).name : placeholder)}
                renderAdornment={(id) =>
                  id ? (
                    <ParticipantEmblem
                      participant={participant(id)}
                      size="choice"
                    />
                  ) : (
                    <View className="h-7 w-7 items-center justify-center rounded-lg bg-accent">
                      <Icon icon={Add01Icon} tone="primary" size={16} />
                    </View>
                  )
                }
                disabled={disabled}
                onSelect={(id) =>
                  onSelect(
                    ranks.map((previous, i) => (i === index ? id : previous)),
                  )
                }
                hideLabel
              />
            </View>
          </View>
        );
      })}
      <Text
        variant="muted"
        className="text-xs"
        accessibilityLiveRegion="polite"
      >
        {t('pickemV2.ranksFilled', { filled, total: ranks.length })}
      </Text>
    </View>
  );
}
