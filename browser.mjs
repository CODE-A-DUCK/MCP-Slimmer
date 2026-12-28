import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { providerCatalog } from "./servers.js";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 850 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    page.setDefaultTimeout(20000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const response = await page.goto("http://localhost:8787");
    const csp = response.headers()["content-security-policy"];
    assert.match(csp, /style-src 'self' 'unsafe-inline'/);
    for (const { favicon } of providerCatalog) {
      if (favicon) assert.ok(csp.includes(new URL(favicon).origin), favicon);
    }
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    assert.equal(
      await page.evaluate(() => {
        const style = document.createElement("style");
        style.textContent = ".csp-style-probe { --probe: active; }";
        document.head.append(style);
        const probe = document.createElement("div");
        probe.className = "csp-style-probe";
        document.body.append(probe);
        const value = getComputedStyle(probe).getPropertyValue("--probe");
        style.remove();
        probe.remove();
        return value.trim();
      }),
      "active",
    );
    await page.waitForFunction(() => document.fonts.check("16px remixicon"));
    assert.ok(
      await page.evaluate(async () => {
        const loaded = await document.fonts.load(
          '16px "Inter Variable"',
          document.body.innerText,
        );
        return loaded.length > 0 && loaded.every((face) => face.status === "loaded");
      }),
    );
    assert.equal(await page.locator("header strong").textContent(), "MCP Slimmer");
    assert.equal(await page.locator("header .brand-mark").count(), 0);
    assert.equal(
      await page.locator("#inspect i").getAttribute("class"),
      "ri-search-line",
    );
    assert.deepEqual(
      await page.locator("#inspect").evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          properties: style.transitionProperty,
          durations: style.transitionDuration,
          timing: style.transitionTimingFunction,
        };
      }),
      {
        properties: "background-color, border-color, color",
        durations: "0.24s, 0.24s, 0.24s",
        timing: "linear, linear, linear",
      },
    );
    assert.notEqual(
      await page
        .locator("#inspect i")
        .evaluate((el) => getComputedStyle(el, "::before").content),
      "none",
    );
    assert.equal(await page.locator("footer").count(), 0);
    assert.equal(
      await page
        .locator("#status")
        .evaluate((el) => getComputedStyle(el).display),
      "none",
    );
    assert.ok(await page.locator("#server .server-mark").isVisible());
    assert.equal(
      await page.locator("#server .server-mark img").getAttribute("src"),
      "https://developers.cloudflare.com/favicon.ico",
    );
    assert.equal(
      await page.locator("#server .server-copy small").textContent(),
      "docs.mcp.cloudflare.com",
    );
    const theme = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      text: getComputedStyle(document.body).color,
      surface: getComputedStyle(document.querySelector("form")).backgroundColor,
      muted: getComputedStyle(document.querySelector("p")).color,
      scheme: getComputedStyle(document.documentElement).colorScheme,
      bodyFont: getComputedStyle(document.body).fontFamily,
      themeColor: document.querySelector('meta[name="theme-color"]').content,
    }));
    assert.deepEqual(theme, {
      background: "rgb(14, 14, 16)",
      text: "rgb(222, 222, 222)",
      surface: "rgb(37, 37, 39)",
      muted: "rgb(158, 158, 158)",
      scheme: "dark",
      bodyFont: '"Inter Variable", Inter, sans-serif',
      themeColor: "#0e0e10",
    });
    assert.ok(
      await page.evaluate(() =>
        ["body", "button", "#server", "h1"].every(
          (selector) =>
            getComputedStyle(document.querySelector(selector)).fontFamily.startsWith(
              '"Inter Variable"',
            ),
        ),
      ),
    );
    const headingStyle = await page.locator("h1").evaluate((el) => ({
      gradient: getComputedStyle(el).backgroundImage,
      clip: getComputedStyle(el).backgroundClip,
    }));
    assert.match(headingStyle.gradient, /^linear-gradient\(90deg/);
    assert.match(headingStyle.gradient, /rgb\(222, 222, 222\)/);
    assert.match(headingStyle.gradient, /rgb\(158, 158, 158\)/);
    assert.equal(headingStyle.clip, "text");
    await page.waitForFunction(() => {
      const icon = document.querySelector("#server .server-mark img");
      return icon?.complete && icon.naturalWidth > 0;
    });
    assert.deepEqual(
      await page.locator("#server .server-mark").evaluate((el) => ({
        border: getComputedStyle(el).borderTopWidth,
        background: getComputedStyle(el).backgroundColor,
      })),
      { border: "0px", background: "rgba(0, 0, 0, 0)" },
    );
    assert.deepEqual(
      await page.evaluate(() => ({
        inspect: getComputedStyle(document.querySelector("#inspect"))
          .backgroundColor,
        inspectText: getComputedStyle(document.querySelector("#inspect")).color,
        inspectBorder: getComputedStyle(document.querySelector("#inspect"))
          .borderTopColor,
      })),
      {
        inspect: "rgb(222, 222, 222)",
        inspectText: "rgb(14, 14, 16)",
        inspectBorder: "rgba(0, 0, 0, 0)",
      },
    );
    assert.equal(
      await page
        .locator("main > form")
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    assert.deepEqual(
      await page.locator("html").evaluate((el) => ({
        gutter: getComputedStyle(el).scrollbarGutter,
        width: getComputedStyle(el).scrollbarWidth,
      })),
      { gutter: "stable", width: "thin" },
    );
    await page.locator("#server").focus();
    await page.keyboard.press("ArrowDown");
    await page.locator(".options").waitFor({ state: "visible" });
    assert.equal(
      await page.locator(".server-option-mark").count(),
      providerCatalog.length,
    );
    assert.equal(
      await page.locator(".server-option-mark img").nth(1).getAttribute("src"),
      "https://openai.com/favicon.ico",
    );
    await page.waitForFunction((expectedCount) => {
      const icons = [...document.querySelectorAll(".server-option-mark img")];
      return (
        icons.length === expectedCount &&
        icons.every((el) => el.complete && el.naturalWidth > 0)
      );
    }, providerCatalog.filter((item) => item.favicon).length);
    assert.equal(
      await page
        .locator(".server-option-mark img")
        .evaluateAll((icons) =>
          icons.every((el) => el.complete && el.naturalWidth > 0),
        ),
      true,
    );
    const noFaviconIndex = providerCatalog.findIndex((item) => !item.favicon);
    assert.notEqual(noFaviconIndex, -1);
    assert.equal(
      await page
        .locator(".server-option-mark")
        .nth(noFaviconIndex)
        .locator("i")
        .getAttribute("class"),
      "ri-global-line",
    );
    assert.deepEqual(
      await page
        .locator(".server-option-mark")
        .first()
        .evaluate((el) => ({
          border: getComputedStyle(el).borderTopWidth,
          background: getComputedStyle(el).backgroundColor,
        })),
      { border: "0px", background: "rgba(0, 0, 0, 0)" },
    );
    assert.equal(
      await page
        .locator(".options")
        .getByRole("option")
        .first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().height)),
      44,
    );
    assert.equal(
      await page
        .locator(".options")
        .getByRole("option")
        .nth(1)
        .evaluate((second) => {
          const first = second.previousElementSibling;
          return (
            second.getBoundingClientRect().top -
            first.getBoundingClientRect().bottom
          );
        }),
      3,
    );
    assert.equal(
      await page
        .locator(".options")
        .evaluate((el) => getComputedStyle(el).animationName),
      "menu-in",
    );
    assert.equal(
      await page
        .locator(".options")
        .evaluate((el) => getComputedStyle(el).opacity),
      "1",
    );
    await page.keyboard.press("Escape");
    await page.locator(".options").waitFor({ state: "hidden" });
    assert.ok(await page.locator(".options").isHidden());
    await page.click("#server");
    await page
      .locator(".options")
      .getByRole("option")
      .nth(width === 390 ? 0 : 1)
      .click();
    await page.route("**/api/inspect", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 350));
      await route.continue();
    });
    await page.click("#inspect");
    await page.locator("#status.loading").waitFor();
    assert.deepEqual(
      await page.locator("#status").evaluate((el) => {
        const status = el.getBoundingClientRect();
        const main = el.closest("main").getBoundingClientRect();
        return {
          text: el.textContent.trim(),
          role: el.getAttribute("role"),
          label: el.getAttribute("aria-label"),
          centered:
            Math.abs(
              status.left + status.width / 2 - (main.left + main.width / 2),
            ) < 1,
          display: getComputedStyle(el).display,
          background: getComputedStyle(el).backgroundColor,
          borderWidth: getComputedStyle(el).borderTopWidth,
          markBackground: getComputedStyle(el.querySelector(".loading-mark"))
            .backgroundColor,
          animation: getComputedStyle(el.querySelector(".loading-mark i"))
            .animationName,
        };
      }),
      {
        text: "Loading tools…",
        role: "progressbar",
        label: "Loading tools",
        centered: true,
        display: "flex",
        background: "rgba(0, 0, 0, 0)",
        borderWidth: "0px",
        markBackground: "rgba(0, 0, 0, 0)",
        animation: "status-spin",
      },
    );
    assert.notEqual(
      await page
        .locator("#status .loading-mark i")
        .evaluate((el) => getComputedStyle(el, "::before").content),
      "none",
    );
    assert.match(
      await page
        .locator("#status .loading-mark i")
        .evaluate((el) => getComputedStyle(el).fontFamily),
      /remixicon/,
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await page
        .locator("#inspect")
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s",
    );
    assert.equal(
      await page
        .locator("#status .loading-mark i")
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator("#tools span").first().waitFor();
    await page.waitForFunction(
      () => !document.querySelector("#inspect").disabled,
    );
    await page.unroute("**/api/inspect");
    assert.deepEqual(
      await page.locator("progress").evaluateAll((bars) =>
        bars.map((bar) => ({
          height: getComputedStyle(bar).height,
          radius: getComputedStyle(bar).borderRadius,
          fill: getComputedStyle(bar).getPropertyValue("--progress-fill"),
          transition: getComputedStyle(bar).getPropertyValue(
            "--progress-value-transition",
          ),
        })),
      ),
      [
        {
          height: "8px",
          radius: "999px",
          fill: "#525252",
          transition: "inline-size .32s cubic-bezier(.2, .8, .2, 1)",
        },
        {
          height: "8px",
          radius: "999px",
          fill: "#dedede",
          transition: "inline-size .32s cubic-bezier(.2, .8, .2, 1)",
        },
      ],
    );
    assert.equal(
      await page
        .locator("#tools small")
        .first()
        .evaluate((el) => getComputedStyle(el).transitionProperty),
      "max-height",
    );
    const collapsedDescriptionHeight = await page
      .locator("#tools small")
      .first()
      .evaluate((el) => el.getBoundingClientRect().height);
    const mainBeforeHover = await page.locator("main").evaluate((el) => {
      const { x, y, width } = el.getBoundingClientRect();
      return { x, y, width };
    });
    await page.locator("#tools label").first().hover();
    await page.waitForTimeout(120);
    const openingDescriptionHeight = await page
      .locator("#tools small")
      .first()
      .evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(
      openingDescriptionHeight > collapsedDescriptionHeight,
      `${openingDescriptionHeight} should exceed ${collapsedDescriptionHeight}`,
    );
    await page.waitForTimeout(280);
    assert.ok(
      (await page
        .locator("#tools small")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height)) >
        openingDescriptionHeight,
    );
    assert.deepEqual(
      await page.locator("main").evaluate((el) => {
        const { x, y, width } = el.getBoundingClientRect();
        return { x, y, width };
      }),
      mainBeforeHover,
    );
    assert.equal(
      await page
        .locator("#modes")
        .evaluate((el) => getComputedStyle(el, "::before").transitionProperty),
      "transform",
    );
    const spacing = await page.locator("section").evaluate((el) => ({
      gap: getComputedStyle(el).gap,
      marginTop: getComputedStyle(el).marginTop,
      padding: getComputedStyle(el.querySelector("article")).padding,
    }));
    assert.deepEqual(spacing, {
      gap: "24px",
      marginTop: "24px",
      padding: width <= 760 ? "20px" : "28px",
    });
    assert.deepEqual(
      await page.evaluate(() =>
        ["#all", "#none"].map(
          (selector) =>
            document.querySelector(selector).getBoundingClientRect().width,
        ),
      ),
      [44, 44],
    );
    await page.getByRole("radio", { name: "4 KiB", exact: true }).hover();
    assert.deepEqual(
      await page
        .getByRole("radio", { name: "4 KiB", exact: true })
        .evaluate((el) => ({
          outline: getComputedStyle(el).outlineStyle,
          border: getComputedStyle(el).borderTopColor,
          shadow: getComputedStyle(el).boxShadow,
        })),
      { outline: "none", border: "rgba(0, 0, 0, 0)", shadow: "none" },
    );
    await page.mouse.move(0, 0);
    await page.waitForTimeout(180);
    await page.locator("#tool-0").hover();
    assert.deepEqual(
      await page.locator("#tool-0").evaluate((el) => ({
        background: getComputedStyle(el).backgroundColor,
        icon: getComputedStyle(el.querySelector("i")).color,
      })),
      {
        background: "rgb(222, 222, 222)",
        icon: "rgb(14, 14, 16)",
      },
    );
    await page.mouse.move(0, 0);
    await page.waitForTimeout(180);
    assert.deepEqual(
      await page.evaluate(() => ({
        inspect: getComputedStyle(document.querySelector("#inspect"))
          .backgroundColor,
        inspectText: getComputedStyle(document.querySelector("#inspect")).color,
        inspectBorder: getComputedStyle(document.querySelector("#inspect"))
          .borderTopColor,
        create: getComputedStyle(document.querySelector("#generate"))
          .backgroundColor,
        createText: getComputedStyle(document.querySelector("#generate")).color,
      })),
      {
        inspect: "rgb(222, 222, 222)",
        inspectText: "rgb(14, 14, 16)",
        inspectBorder: "rgba(0, 0, 0, 0)",
        create: "rgb(222, 222, 222)",
        createText: "rgb(14, 14, 16)",
      },
    );
    assert.ok(
      (await page
        .locator("#generate")
        .evaluate((el) => el.getBoundingClientRect().height)) <= 42,
    );
    assert.ok(
      !(
        await page
          .locator("#tools span")
          .first()
          .evaluate((el) => getComputedStyle(el).fontFamily)
      )
        .toLowerCase()
        .includes("mono"),
    );
    await page.click("#none");
    const limits = page.getByRole("radiogroup", { name: "Output limit" });
    assert.equal(await limits.getByText("32 KiB", { exact: true }).count(), 1);
    assert.equal(
      await limits
        .getByRole("radio", { name: "16 KiB" })
        .getAttribute("aria-checked"),
      "true",
    );
    await limits.getByRole("radio", { name: "4 KiB" }).click();
    assert.ok(await page.isDisabled("#generate"));
    await page.getByRole("checkbox").first().press("Space");
    await page.getByRole("radio", { name: "Compact" }).click();
    assert.ok(
      await page
        .locator("#modes")
        .evaluate((el) => el.classList.contains("mode-compact")),
    );
    await page.route("**/api/create", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 180));
      await route.abort("failed");
    });
    await page.click("#generate");
    await page.locator('#toast[role="status"]').waitFor();
    const toastBounds = await page.locator("#toast").evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          centerOffset: box.left + box.width / 2 - innerWidth / 2,
          bottomGap: innerHeight - box.bottom,
        };
      });
    assert.ok(
      Math.abs(toastBounds.centerOffset) < 1 &&
        Math.abs(toastBounds.bottomGap - 24) < 1,
      JSON.stringify(toastBounds),
    );
    assert.equal(
      (await page.locator("#toast").textContent()).trim(),
      "Verifying selection…",
    );
    await page.locator('#toast[role="alert"]').waitFor();
    assert.equal(
      (await page.locator("#toast").textContent()).trim(),
      "Failed to fetch",
    );
    assert.equal(
      await page.locator("#toast .toast-icon").getAttribute("class"),
      "ri-close-circle-line toast-icon",
    );
    assert.equal(
      await page
        .locator("#toast .toast-icon")
        .evaluate((el) => getComputedStyle(el).color),
      "rgb(255, 95, 86)",
    );
    assert.equal(await page.locator("#status").textContent(), "");
    await page.unroute("**/api/create");
    await page.route("**/api/create", async (route) => {
      const config = route.request().postDataJSON();
      const encoded = Buffer.from(JSON.stringify(config)).toString("base64url");
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          endpoint: `http://localhost:8787/p/${encoded}.${"a".repeat(43)}/mcp`,
        }),
      });
    });
    await page.click("#generate");
    await page.waitForSelector("#output");
    assert.equal(await page.locator("#toast").count(), 0);
    await page.waitForFunction(() => {
      const output = document.querySelector("#output");
      return output && getComputedStyle(output).opacity === "1";
    });
    assert.equal(await page.locator("#output #copy").count(), 1);
    assert.equal(await page.locator("#copy").textContent(), "Copy");
    assert.ok(
      await page.evaluate(() => {
        const combobox = document
          .querySelector("#server")
          .getBoundingClientRect().height;
        const button = document
          .querySelector("#copy")
          .getBoundingClientRect().height;
        return Math.abs(button / combobox - 0.86) < 0.01;
      }),
    );
    assert.equal(
      await page
        .locator("#copy")
        .evaluate((button) => button.getBoundingClientRect().height),
      await page
        .locator("#inspect")
        .evaluate((button) => button.getBoundingClientRect().height),
    );
    assert.deepEqual(
      await page.locator("#copy").evaluate((button) => ({
        background: getComputedStyle(button).backgroundColor,
        color: getComputedStyle(button).color,
        radius: getComputedStyle(button).borderRadius,
      })),
      {
        background: "rgb(222, 222, 222)",
        color: "rgb(14, 14, 16)",
        radius: "10px",
      },
    );
    await page.click("#copy");
    await page.mouse.move(0, 0);
    const endpointValue = await page.evaluate(() =>
      navigator.clipboard.readText(),
    );
    assert.equal(
      JSON.parse(
        Buffer.from(
          new URL(endpointValue).pathname.split("/")[2].split(".")[0],
          "base64url",
        ).toString(),
      ).limitKiB,
      4,
    );
    assert.equal(await page.inputValue("#endpoint"), endpointValue);
    assert.ok(await page.locator("#output").isVisible());
    const promptValue = await page.inputValue("#prompt-value");
    assert.match(promptValue, /^Add remote MCP server "slimmer"/);
    assert.match(promptValue, /Transport: Streamable HTTP/);
    assert.ok(promptValue.includes(`URL: ${endpointValue}`));
    assert.match(promptValue, /Keep existing MCP servers/);
    assert.deepEqual(
      await page
        .locator("#output .copy-action")
        .evaluateAll((buttons) =>
          buttons.map((button) =>
            Math.round(button.getBoundingClientRect().width),
          ),
        ),
      [112, 112],
    );
    assert.deepEqual(
      await page.locator("#output .copy-action").evaluateAll((buttons) =>
        buttons.map((button) => ({
          background: getComputedStyle(button).backgroundColor,
          color: getComputedStyle(button).color,
          radius: getComputedStyle(button).borderRadius,
        })),
      ),
      [
        {
          background: "rgb(222, 222, 222)",
          color: "rgb(14, 14, 16)",
          radius: "10px",
        },
        {
          background: "rgb(222, 222, 222)",
          color: "rgb(14, 14, 16)",
          radius: "10px",
        },
      ],
    );
    assert.deepEqual(
      await page.locator("#output .copy-field-head > label").allTextContents(),
      ["URL", "Prompt"],
    );
    assert.deepEqual(
      await page.locator("#output .copy-field-control").evaluateAll((rows) =>
        rows.map((row) => {
          const field = row.querySelector("input").getBoundingClientRect();
          const button = row.querySelector("button").getBoundingClientRect();
          const combobox = document
            .querySelector("#server")
            .getBoundingClientRect().height;
          return {
            centered:
              Math.abs(
                field.top + field.height / 2 - (button.top + button.height / 2),
              ) < 1,
            formula: Math.abs(button.height / combobox - 0.86) < 0.01,
          };
        }),
      ),
      [
        { centered: true, formula: true },
        { centered: true, formula: true },
      ],
    );
    const controlMetrics = await page.evaluate(() => {
      const combobox = document
        .querySelector("#server")
        .getBoundingClientRect().height;
      const buttons = [
        ...document.querySelectorAll(
          'button:not(#server):not(.check):not([role="radio"])',
        ),
      ];
      const segments = [...document.querySelectorAll(".segments")];
      const radios = [
        ...document.querySelectorAll('.segments [role="radio"]'),
      ];
      return {
        buttonRatios: buttons.map(
          (button) => button.getBoundingClientRect().height / combobox,
        ),
        segmentHeights: segments.map((segment) =>
          segment.getBoundingClientRect().height,
        ),
        segmentRatios: segments.map(
          (segment) => segment.getBoundingClientRect().height / combobox,
        ),
        radioCentered: radios.every((radio) => {
          const style = getComputedStyle(radio);
          return (
            style.display === "flex" &&
            style.alignItems === "center" &&
            style.justifyContent === "center" &&
            style.paddingTop === "0px"
          );
        }),
        radioTextShifted: radios.every(
          (radio) =>
            getComputedStyle(radio.querySelector("span")).translate ===
            "0px -2px",
        ),
      };
    });
    assert.ok(
      controlMetrics.buttonRatios.every((ratio) => Math.abs(ratio - 0.86) < 0.01) &&
        controlMetrics.segmentHeights.every((height) => Math.round(height) === 38) &&
        controlMetrics.segmentRatios.every((ratio) => Math.abs(ratio - 0.86) < 0.01) &&
        controlMetrics.radioCentered &&
        controlMetrics.radioTextShifted,
      JSON.stringify(controlMetrics),
    );
    assert.deepEqual(
      await page.locator("#output").evaluate((el) => ({
        opacity: getComputedStyle(el).opacity,
        transition: getComputedStyle(el).transitionProperty,
        duration: getComputedStyle(el).transitionDuration,
      })),
      {
        opacity: "1",
        transition: "opacity, translate",
        duration: "0.24s, 0.24s",
      },
    );
    await page.click("#setup");
    const copiedPrompt = (
      await page.evaluate(() => navigator.clipboard.readText())
    ).replaceAll("\r\n", "\n");
    const expectedPrompt = `Add remote MCP server "slimmer" to the current harness.\nTransport: Streamable HTTP\nURL: ${endpointValue}\n\nKeep existing MCP servers and verify the connection. If you can't edit setup, return the exact config and file path.`;
    assert.equal(copiedPrompt, expectedPrompt);
    assert.equal(
      await page.inputValue("#prompt-value"),
      expectedPrompt.replaceAll(/\r?\n/g, ""),
    );
    assert.equal(
      await page
        .locator("#prompt-value")
        .evaluate((el) => getComputedStyle(el).textOverflow),
      "ellipsis",
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    console.log(width, await page.textContent("#delta"));
    await page.getByRole("radio", { name: "Compact" }).press("ArrowRight");
    assert.equal(
      await page
        .getByRole("radio", { name: "Aggressive" })
        .getAttribute("aria-checked"),
      "true",
    );
    assert.ok(await page.isHidden("#output"));
    await page.click("#all");
    await page.click("#generate");
    await page.waitForSelector("#output");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await page
        .locator("#output")
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s",
    );
    assert.equal(
      await page
        .locator("main > form")
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    assert.equal(
      await page
        .locator("#server .server-chevron")
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s",
    );
    assert.equal(
      await page
        .locator("#modes")
        .evaluate((el) => getComputedStyle(el, "::before").transitionDuration),
      "0s",
    );
    assert.equal(
      await page
        .locator("#tools small")
        .first()
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s",
    );
    assert.equal(
      await page
        .locator('progress[aria-label="After"]')
        .evaluate((bar) =>
          getComputedStyle(bar).getPropertyValue("--progress-value-transition"),
        ),
      "none",
    );
    await page.click("#server");
    await page
      .locator(".options")
      .getByRole("option")
      .nth(width === 390 ? 1 : 0)
      .click();
    assert.ok(await page.isHidden("#tools"));
    assert.ok(await page.isHidden("#output"));
    await page.close();
  }
} finally {
  await browser.close();
}
