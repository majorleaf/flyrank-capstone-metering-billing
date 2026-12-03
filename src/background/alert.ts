
export interface JobAlert {
    readonly job: string;
    readonly message: string;
}

export interface Alerter {
    send(alert: JobAlert): Promise<void>;
}

export class WebhookAlerter implements Alerter {
   constructor(private readonly url: string | undefined ) {}

   async send(alert: JobAlert): Promise<void> {
    console.error("JOB ALERT", alert);
    if (!this.url) return;
    try {
        const res = await fetch(this.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: `[${alert.job}] failed: ${alert.message}` }),
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) console.error("alert delivery rejected", { status: res.status })
    } catch(err: unknown) {
     // delivery failure is not to be msked by original job error
     console.error("alert delivery failed", {
        message: err instanceof Error ? err.message : String(err),
     });
    }
   }
}
