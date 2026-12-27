// The status starter's section of its own (docs/spec/v0.1.md, Pages and sections of your own):
// the last 90 days of each service, one bar a day, and the share of the time it was up. The
// page loads the data on the server (Uptime.load.server.ts), so it is in the page's first HTML.
import type { CustomSectionProps } from "#/generated/custom";
import { Section } from "#/kit/Landing";
import type { load } from "./Uptime.load.server";
import { uptime } from "./uptime";

const DAYS = 90;

type Props = CustomSectionProps & { data: Awaited<ReturnType<typeof load>> };

export function Uptime({ name, texts, title, text, data }: Props) {
  return (
    <Section id={name} texts={texts} title={title} text={text}>
      <ul className="space-y-6">
        {data.services.map((service) => {
          const { days, up } = uptime(service.outages, data.now, DAYS);
          const percent = `${(Math.floor(up * 10_000) / 100).toFixed(2)}%`;
          return (
            <li key={service.id}>
              <div className="mb-2 flex justify-between gap-4 text-sm">
                <span className="font-medium">{service.name}</span>
                <span className="text-muted-foreground">{percent} up</span>
              </div>
              <div
                role="img"
                aria-label={`${service.name}: ${percent} up over the last ${DAYS} days`}
                className="flex h-8 gap-px"
              >
                {days.map((day) => (
                  <span
                    key={day.date}
                    title={`${day.date}: ${day.minutes ? `${day.minutes} minutes down` : "no incidents"}`}
                    className={`flex-1 rounded-sm ${day.minutes === 0 ? "bg-success" : day.minutes < 60 ? "bg-warning" : "bg-destructive"}`}
                  />
                ))}
              </div>
              <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                <span>{DAYS} days ago</span>
                <span>Today</span>
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
