import { useState } from "react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { FieldLabel, SelectInput, TextInput, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Play, TerminalSquare } from "lucide-react";
import type { AnalyzeRequest } from "@/lib/api";

const AUTHORS = ["senior_dev", "junior_dev", "dev_team", "maya_chen", "arjun_r", "priya_r"];
const BRANCHES = [
  "main",
  "master",
  "feature/login-v2",
  "feature/dashboard-v3",
  "feature/api-v2",
  "hotfix/auth-patch",
  "hotfix/data-utils",
];
const REPOS = ["mindmirror/user-service", "mindmirror/auth-service", "mindmirror/billing-api", "mindmirror/analytics", "mindmirror/web-app"];

export interface CodeInputState {
  code: string;
  author: string;
  branch: string;
  repo: string;
  pushMinutesFromNow: number;
  deadlineMinutesFromNow: number;
}

export function CodeInput({
  state,
  setState,
  onSubmit,
  busy,
}: {
  state: CodeInputState;
  setState: (s: CodeInputState) => void;
  onSubmit: (payload: AnalyzeRequest) => void;
  busy?: boolean;
}) {
  const update = <K extends keyof CodeInputState>(k: K, v: CodeInputState[K]) =>
    setState({ ...state, [k]: v });

  const hoursToDeadline = ((state.deadlineMinutesFromNow - state.pushMinutesFromNow) / 60).toFixed(1);

  const submit = () => {
    const now = new Date();
    const push = new Date(now.getTime() + state.pushMinutesFromNow * 60_000);
    const deadline = new Date(now.getTime() + state.deadlineMinutesFromNow * 60_000);
    onSubmit({
      code: state.code,
      author: state.author,
      branch: state.branch,
      repo: state.repo,
      push_time: push.toISOString(),
      deadline: deadline.toISOString(),
    });
  };

  return (
    <Card>
      <CardHeader
        icon={<TerminalSquare className="w-4 h-4" strokeWidth={1.75} />}
        title="Push payload"
        subtitle="Edit any field then hit analyze."
        right={
          <Chip tone="neutral" outline>
            {hoursToDeadline} h to deadline
          </Chip>
        }
      />
      <CardBody className="pt-1">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
          <div>
            <FieldLabel>Author</FieldLabel>
            <SelectInput value={state.author} onChange={(e) => update("author", e.target.value)}>
              {AUTHORS.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </SelectInput>
          </div>
          <div>
            <FieldLabel>Branch</FieldLabel>
            <SelectInput value={state.branch} onChange={(e) => update("branch", e.target.value)}>
              {BRANCHES.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </SelectInput>
          </div>
          <div>
            <FieldLabel>Repository</FieldLabel>
            <SelectInput value={state.repo} onChange={(e) => update("repo", e.target.value)}>
              {REPOS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </SelectInput>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <FieldLabel hint="minutes from now">Push time offset</FieldLabel>
            <TextInput
              type="number"
              value={state.pushMinutesFromNow}
              onChange={(e) => update("pushMinutesFromNow", Number(e.target.value || 0))}
            />
          </div>
          <div>
            <FieldLabel hint="minutes from now">Deadline offset</FieldLabel>
            <TextInput
              type="number"
              value={state.deadlineMinutesFromNow}
              onChange={(e) => update("deadlineMinutesFromNow", Number(e.target.value || 0))}
            />
          </div>
        </div>

        <div>
          <FieldLabel hint="Python / JS / JSON">Source snippet</FieldLabel>
          <Textarea
            rows={12}
            value={state.code}
            onChange={(e) => update("code", e.target.value)}
            className="min-h-[240px] resize-y scroll-tame"
            spellCheck={false}
          />
        </div>

        <div className="mt-4 flex justify-end items-center">
          <Button onClick={submit} loading={busy}>
            <Play className="w-4 h-4" strokeWidth={1.75} />
            Analyze push
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
