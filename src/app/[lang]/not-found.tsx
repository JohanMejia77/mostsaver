import { lang } from "next/root-params";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { navNetworks } from "@/lib/site/nav";
import { NetworkIcon } from "@/components/site/network-icon";

export default async function NotFound() {
  const value = await lang();
  const locale = isLocale(value) ? value : "en";
  const dict = await getDictionary(locale);
  const networks = navNetworks(locale, dict);

  return (
    <main id="main" className="section">
      <div className="wrap grid max-w-3xl gap-6">
        <h1 className="t-display">{dict.common.notFoundTitle}</h1>
        <p className="t-lead">{dict.common.notFoundBody}</p>
        <ul className="flex flex-wrap gap-3">
          {networks.map((network) => (
            <li key={network.id}>
              <a href={network.href} className="btn btn-glass inline-flex min-h-12 items-center gap-2 rounded-full px-5 text-[15px] font-medium">
                <NetworkIcon network={network.id} size={18} />
                {network.name}
              </a>
            </li>
          ))}
        </ul>
        <p>
          <a href={`/${locale}`} className="link text-[15px] font-medium">
            {dict.common.notFoundBack}
          </a>
        </p>
      </div>
    </main>
  );
}
