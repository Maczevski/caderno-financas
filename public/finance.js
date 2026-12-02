'use strict';
(() => {
const groups = {
  income: [['Salário','salario|pagamento'],['Freelance','freelance|freela'],['Investimentos','investimentos?|rendimentos?'],['Reembolso','reembolsos?'],['Outras entradas','outras entradas']],
  expense: [['Alimentação','alimentacao|almoco|jantar|mercado|lanche|restaurante|comida|supermercado'],['Moradia','moradia|aluguel|condominio'],['Transporte','transporte|uber|combustivel|onibus|gasolina'],['Lazer','lazer|cinema'],['Saúde','saude|farmacia|consulta medica'],['Educação','educacao|escola|curso'],['Compras','compras|roupa'],['Contas','contas|energia|internet'],['Outras saídas','outras saidas']]
};
const normal = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const categoryMatches = (text,type) => groups[type].filter(([,pattern]) => new RegExp('\\b(?:'+pattern+')\\b').test(text)).map(([name])=>name);
const categories = {groups, normal, categoryMatches};
if (typeof module !== 'undefined') module.exports = categories;
else window.financeCategories = categories;
})();
