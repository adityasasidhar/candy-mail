// Injected into the current tab on demand. Returns { platform, content }.
(() => {
    const MAX_DESCRIPTION = 6000;
    const MAX_PAGE_TEXT = 12000;

    const host = location.hostname.replace(/^www\./, "");
    const path = location.pathname;
    const onSite = (domain) => host === domain || host.endsWith(`.${domain}`);

    const getPlatform = () => {
        if (onSite("linkedin.com")) {
            if (path.startsWith("/jobs/")) return "LinkedIn Job";
            if (path.startsWith("/company/")) return "LinkedIn Company";
            if (path.startsWith("/in/")) return "LinkedIn Profile";
            return "LinkedIn";
        }
        if (onSite("github.com")) return "GitHub";
        if (onSite("indeed.com")) return "Indeed Job";
        if (onSite("glassdoor.com")) return "Glassdoor";
        if (onSite("lever.co")) return "Lever Job";
        if (onSite("greenhouse.io")) return "Greenhouse Job";
        if (onSite("ashbyhq.com")) return "Ashby Job";
        if (onSite("workday.com") || onSite("myworkdayjobs.com")) return "Workday Job";
        if (/careers|jobs|openings/.test(host + path)) return "Careers Page";
        return "Web";
    };

    // First non-empty text among the selectors, tried in order.
    const textOf = (...selectors) => {
        for (const selector of selectors) {
            const text = document.querySelector(selector)?.innerText.trim();
            if (text) return text;
        }
        return "";
    };

    // Breaks go in before closing tags so list items don't run together.
    const htmlToText = (html) => new DOMParser()
        .parseFromString(html.replace(/<br|<\/(p|li|div|h\d)>/gi, "\n$&"), "text/html")
        .body.textContent.trim();

    // schema.org data. Most job boards embed a JobPosting for Google Jobs, and it
    // is far more stable than their class names.
    const structuredData = [...document.querySelectorAll('script[type="application/ld+json"]')]
        .flatMap(script => {
            try {
                return JSON.parse(script.textContent);
            } catch {
                return [];
            }
        })
        .flatMap(item => item?.["@graph"] ?? item)
        .filter(item => item && typeof item === "object");
    const findByType = (type) => structuredData.find(item => [item["@type"]].flat().includes(type));

    const names = (value) => [value].flat().map(item => item?.name ?? item).filter(item => typeof item === "string").join(", ");

    const getStructuredJob = () => {
        const job = findByType("JobPosting");
        if (!job) return {};
        const address = [job.jobLocation].flat()[0]?.address;
        const salary = job.baseSalary?.value;
        const amount = salary?.minValue ? `${salary.minValue}-${salary.maxValue ?? ""}` : salary?.value;
        return {
            title: job.title,
            company: names(job.hiringOrganization),
            location: typeof address === "string"
                ? address
                : [address?.addressLocality, address?.addressRegion, names(address?.addressCountry)].filter(Boolean).join(", "),
            salary: amount && [job.baseSalary.currency, amount, salary.unitText && `per ${salary.unitText.toLowerCase()}`].filter(Boolean).join(" "),
            details: [job.employmentType].flat().filter(Boolean).join(", "),
            // Often HTML, and often escaped HTML inside HTML.
            description: htmlToText(htmlToText(job.description ?? ""))
        };
    };

    // Fallbacks for pages without structured data, such as signed-in LinkedIn.
    const SITE_SELECTORS = {
        "LinkedIn Job": () => ({
            title: textOf(".job-details-jobs-unified-top-card__job-title", ".topcard__title", "h1"),
            company: textOf(
                ".job-details-jobs-unified-top-card__company-name",
                ".topcard__org-name-link",
                ".jobs-unified-top-card__company-name a"
            ),
            location: textOf(
                ".job-details-jobs-unified-top-card__bullet",
                ".topcard__flavor--bullet",
                ".jobs-unified-top-card__bullet"
            ),
            details: [...document.querySelectorAll(".job-details-jobs-unified-top-card__job-insight, .description__job-criteria-item")]
                .map(el => el.innerText.trim()).join(", "),
            description: textOf(
                ".jobs-description__content",
                ".jobs-box__html-content",
                ".description__text",
                ".show-more-less-html__markup",
                ".jobs-description",
                "#job-details"
            )
        }),
        "Indeed Job": () => ({
            title: textOf('[data-testid="jobsearch-JobInfoHeader-title"]', ".jobsearch-JobInfoHeader-title", "h1"),
            company: textOf('[data-testid="inlineHeader-companyName"]', "[data-company-name]"),
            location: textOf('[data-testid="job-location"]', ".jobsearch-JobInfoHeader-subtitle > div:last-child"),
            salary: textOf(".jobsearch-JobMetadataHeader-salarySnippet"),
            description: textOf("#jobDescriptionText")
        }),
        "Greenhouse Job": () => ({
            title: textOf(".app-title", "h1"),
            company: textOf(".company-name") || document.title.split(" at ")[1]?.split(" - ")[0].trim(),
            location: textOf(".location", '[class*="location"]'),
            description: textOf("#content", ".content", '[class*="description"]')
        }),
        "Lever Job": () => ({
            title: textOf(".posting-headline h2", "h2"),
            company: document.querySelector(".main-header-logo img")?.alt.replace(/ logo$/i, ""),
            location: textOf(".posting-categories .location", ".workplaceTypes"),
            description: [...document.querySelectorAll(".posting-page .section")].map(el => el.innerText.trim()).join("\n\n")
        }),
        "Workday Job": () => ({
            title: textOf('[data-automation-id="jobPostingHeader"]', "h1", "h2"),
            company: textOf('[data-automation-id="company"]'),
            location: textOf('[data-automation-id="locations"]'),
            description: textOf('[data-automation-id="jobPostingDescription"]')
        }),
        "Careers Page": () => ({
            title: textOf("h1", '[class*="job-title"]', '[class*="jobTitle"]', '[class*="position-title"]'),
            company: textOf('[class*="company"]', '[class*="employer"]', '[data-testid*="company"]'),
            description: textOf('[class*="description"]', '[class*="job-details"]', '[class*="responsibilities"]')
        })
    };

    const getJob = (platform) => {
        const job = SITE_SELECTORS[platform]?.() ?? {};
        for (const [key, value] of Object.entries(getStructuredJob())) {
            if (value) job[key] = value;
        }
        return job;
    };

    const describeEntity = (item) => item && [
        ["Name", item.name],
        ["Role", names(item.jobTitle)],
        ["Works at", names(item.worksFor)],
        ["Education", names(item.alumniOf)],
        ["About", item.description]
    ];

    const getLinkedInFacts = () => [
        ["Company", textOf("h1.org-top-card-summary__title")],
        ["Tagline", textOf(".org-top-card-summary__tagline")],
        ["Industry", textOf(".org-top-card-summary__industry")],
        ["Name", textOf(".text-heading-xlarge", "h1.inline")],
        ["Headline", textOf(".text-body-medium.break-words", ".top-card-layout__headline")],
        ["Location", textOf(".text-body-small.inline.t-black--light", ".top-card__subline-item")]
    ];

    // Page text with navigation, ads and hidden elements left out.
    const NOISE = [
        "script", "style", "noscript", "template", "iframe", "svg", "nav", "footer", "aside",
        "header:not(main header, article header)",
        '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '[role="dialog"]',
        ".ad", ".ads", ".popup", "#cookie-banner", ".menu", ".sidebar", ".visually-hidden", ".sr-only",
        ".global-nav", ".msg-overlay-container", ".artdeco-modal", ".artdeco-toasts", ".feed-shared-update"
    ].join(",");

    const getPageText = () => {
        const parts = [];
        const visit = (node) => {
            if (node.nodeType === Node.TEXT_NODE) {
                parts.push(node.data.replace(/\s+/g, " "));
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE || node.matches(NOISE)) return;
            const { display } = getComputedStyle(node);
            if (display === "none") return;
            // Without a break, "<li>React</li><li>Node</li>" would read "ReactNode".
            const edge = display === "inline" || display === "contents" ? "" : "\n";
            parts.push(node.tagName === "BR" ? "\n" : edge);
            node.childNodes.forEach(visit);
            parts.push(edge);
        };
        visit(document.body);
        return parts.join("")
            .replace(/\b(see|show) (more|less)\b/gi, "")
            .replace(/[ \t]*\n\s*/g, "\n")
            .trim();
    };

    const section = (title, facts) => {
        const lines = (facts ?? []).filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`);
        return lines.length ? `## ${title}\n${lines.join("\n")}` : "";
    };
    const meta = (selector) => document.querySelector(selector)?.content;

    const platform = getPlatform();
    const job = getJob(platform);

    return {
        platform,
        content: [
            section("Page", [
                ["Title", document.title],
                ["Description", meta('meta[name="description"]') || meta('meta[property="og:description"]')]
            ]),
            section("Person", describeEntity(findByType("Person") ?? findByType("ProfilePage")?.mainEntity)),
            section("Organization", describeEntity(findByType("Organization"))),
            onSite("linkedin.com") && section("LinkedIn", getLinkedInFacts()),
            section("Job", [
                ["Title", job.title],
                ["Company", job.company],
                ["Location", job.location],
                ["Salary", job.salary],
                ["Details", job.details],
                ["Description", job.description?.slice(0, MAX_DESCRIPTION)]
            ]),
            `## Page text\n${getPageText().slice(0, MAX_PAGE_TEXT)}`
        ].filter(Boolean).join("\n\n")
    };
})();
