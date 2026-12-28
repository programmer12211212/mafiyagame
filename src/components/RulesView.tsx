import { ROLE_DEFINITIONS } from '../game/roles';

export function RulesView() {
  const allRoles = Object.values(ROLE_DEFINITIONS);
  const activeRoles = allRoles.filter((r) => r.isImplemented);
  const plannedRoles = allRoles.filter((r) => !r.isImplemented);

  return (
    <main className="animate-page-enter max-w-6xl mx-auto px-4 sm:px-8 py-8 space-y-8">
      <section className="space-y-2">
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#E6C785]">
          Qora Shahar Qoidalari
        </h1>
        <p className="text-sm text-[#9299A6] max-w-3xl">
          Rollar har bir o‘yin boshida server tomonidan kriptografik tasodifiy algoritm bilan beriladi. Har bir foydalanuvchi 55 🚬 evaziga stolda qatnashadi; g‘olibga 60 🚬 (+5 sof foyda) va +5 EXP beriladi.
        </p>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <article style={{ animationDelay: '40ms' }} className="luxury-card luxury-card-interactive animate-card-rise rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-2xl font-bold text-[#E6C785]">O‘yin bosqichlari</h2>
          <ul className="space-y-2 text-xs sm:text-sm text-[#F3F4F6]/85">
            <li>1. Tun (60 soniya) — Tungi rollar yashirin harakat qiladi.</li>
            <li>2. Tong — Halok bo‘lganlar yoki saqlab qolinganlar e’lon qilinadi.</li>
            <li>3. Muhokama (60 soniya) — Tirik o‘yinchilar fikr almashadi; hamma qizil tugmani bossa, 5 soniyadan so‘ng ovoz berish boshlanadi.</li>
            <li>4. Ovoz berish (45 soniya) — Tenglik bo‘lsa qayta ovoz berish (30 soniya), ikkinchi tenglikda hech kim chiqarilmaydi.</li>
            <li>5. Tasdiqlash (20 soniya) — «Ha» ovozi ko‘p bo‘lsa nomzod chiqariladi.</li>
          </ul>
        </article>

        <article style={{ animationDelay: '100ms' }} className="luxury-card luxury-card-interactive animate-card-rise rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-2xl font-bold text-[#E6C785]">Balans (🚬) va 15 kishilik tarkib</h2>
          <ul className="space-y-2 text-xs sm:text-sm text-[#F3F4F6]/85">
            <li>· Kirish to‘lovi — 55 🚬; g‘alaba — 60 🚬 (+5 sof foyda) va +5 EXP.</li>
            <li>· Mafia (4): Don (1), Mafia (3).</li>
            <li>· Shahar (10): Komissar (1), Doktor (1), Tansoqchi (1), Jurnalist (1), Mer (1), Veteran (1), Oddiy fuqaro (4).</li>
            <li>· Neytral (1): Manyak (1).</li>
            <li>· Kichik xonalarda (6–14) asosiy rollar birinchi bo‘lib random tarqatiladi.</li>
          </ul>
        </article>
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl font-bold text-[#E6C785]">Faol rollar</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {activeRoles.map((role, idx) => (
            <article
              key={role.id}
              style={{ animationDelay: `${Math.min(idx * 45, 320)}ms` }}
              className="luxury-card luxury-card-interactive animate-card-rise rounded-xl p-5 space-y-2"
            >
              <div className="flex items-center justify-between text-xs text-[#D5AF65]">
                <span>
                  {role.team === 'mafia'
                    ? 'Mafia jamoasi'
                    : role.team === 'solo'
                      ? 'Mustaqil'
                      : 'Tinch aholi'}
                </span>
              </div>
              <h3 className="font-display text-xl font-bold text-[#F3F4F6]">{role.name}</h3>
              <p className="text-xs text-[#9299A6]">{role.summary}</p>
              <p className="text-xs text-[#E6C785]/90 pt-1">{role.nightRule}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl font-bold text-[#E6C785]">
          Keyingi bosqich rollari
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {plannedRoles.map((role, idx) => (
            <article
              key={role.id}
              style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
              className="animate-card-rise rounded-xl border border-[#D5AF65]/18 bg-[#101827] p-4 space-y-1.5 transition-colors hover:border-[#D5AF65]/45"
            >
              <h3 className="font-display text-lg font-bold text-[#E6C785]">{role.name}</h3>
              <p className="text-xs text-[#9299A6]">{role.summary}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
